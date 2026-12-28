const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createRequire } = require('node:module');
const test = require('node:test');

const load = createRequire(require.resolve('../server/package.json'));
const express = load('express');
const jwt = load('jsonwebtoken');

test('微信登录只返回固定错误，成功时保留用户信息和 JWT', async (t) => {
  const config = { wx: { appid: randomUUID(), secret: randomUUID() }, jwtSecret: randomUUID() };
  const code = randomUUID();
  const openid = randomUUID();
  const session = { openid, session_key: randomUUID() };
  let upstream = session;
  let request;
  let dbCalls = 0;
  let dbError;
  let user;

  // 隔离微信和数据库，使用真实 Express 路由、校验和签名逻辑。
  const axios = {
    async get(url, options) {
      request = { url, ...options };
      if (upstream instanceof Error) throw upstream;
      return { data: upstream };
    }
  };
  function knex() {
    dbCalls++;
    if (dbError) throw dbError;
    return {
      where() { return this; },
      first() { return user; },
      insert(data) {
        user = { id: 12, total_conversions: 0, ...data };
        return [user.id];
      },
      update(data) { Object.assign(user, data); }
    };
  }
  knex.fn = { now: () => new Date() };
  for (const [id, mock] of [['axios', axios], ['./src/config', config], ['./src/models/knex', knex]]) {
    require.cache[load.resolve(id)] = { loaded: true, exports: mock };
  }

  const app = express();
  app.use(express.json());
  app.use('/api/auth', load('./src/routes/auth'));
  require.cache[load.resolve('./src/services/storage')] = { loaded: true, exports: {} };
  app.use('/api/user', load('./src/routes/user'));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const logs = [];
  for (const method of ['warn', 'error', 'log']) {
    t.mock.method(console, method, (...args) => logs.push(args));
  }
  async function login(status, body = { code }) {
    logs.length = 0;
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3000)
    });
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  }
  async function failure(status, expectedCode, body) {
    const result = await login(status, body);
    assert.deepEqual(Object.keys(result).sort(), ['code', 'message']);
    assert.equal(result.code, expectedCode);
    assert.match(result.message, /^[\u4e00-\u9fff，]+$/u);
    assert.deepEqual(logs, [['[auth.login]', expectedCode]]);
  }

  await failure(400, 'LOGIN_BAD_REQUEST', { code: '  ' });
  config.wx.secret = '';
  await failure(503, 'WECHAT_CONFIG');
  assert.equal(request, undefined);
  config.wx.secret = randomUUID();
  for (const [errcode, status, reason] of [
    [40029, 400, 'WECHAT_CODE_INVALID'], [40163, 400, 'WECHAT_CODE_INVALID'],
    [40013, 503, 'WECHAT_CONFIG'], [40125, 503, 'WECHAT_CONFIG'], [40164, 503, 'WECHAT_CONFIG'],
    [40226, 403, 'WECHAT_BLOCKED'], [45011, 429, 'WECHAT_RATE_LIMIT'],
    [-1, 502, 'WECHAT_UNAVAILABLE'], [99999, 502, 'WECHAT_UNAVAILABLE']
  ]) {
    upstream = { errcode, errmsg: config.wx.secret + code, ...session };
    await failure(status, reason);
  }
  assert.equal(request.params.js_code, code);
  assert.equal(request.timeout, 10000);
  assert.equal(request.maxRedirects, 0);
  for (const data of [null, {}, '<html>', { errcode: 0, openid: ' ' }]) {
    upstream = data;
    await failure(502, 'WECHAT_UNAVAILABLE');
  }
  upstream = Object.assign(new Error(request.url + code), { config: request, code: 'ENOTFOUND' });
  await failure(502, 'WECHAT_UNAVAILABLE');
  upstream.response = { status: 429 };
  await failure(429, 'WECHAT_RATE_LIMIT');
  upstream.response = undefined;
  for (const reason of ['ETIMEDOUT', 'ECONNABORTED']) {
    upstream.code = reason;
    await failure(504, 'WECHAT_TIMEOUT');
  }
  assert.equal(dbCalls, 0);
  upstream = session;
  dbError = new Error('SELECT * FROM users WHERE openid = ' + openid);
  await failure(503, 'LOGIN_DATABASE');
  dbError = null;
  const result = await login(200);
  assert.deepEqual(logs, []);
  assert.deepEqual(Object.keys(result).sort(), ['token', 'user']);
  assert.deepEqual(result.user, { id: 12, openid, nickname: '', avatarUrl: '', totalConversions: 0 });
  const claims = jwt.verify(result.token, config.jwtSecret);
  assert.equal(claims.id, 12);
  assert.equal(claims.openid, openid);
  assert.equal(claims.session_key, undefined);
  const updated = await login(200, { code, nickname: '鸭鸭' });
  assert.equal(updated.user.nickname, '鸭鸭');
  async function profileStatus() {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/user/profile', {
      headers: { Authorization: 'Bearer ' + result.token },
      signal: AbortSignal.timeout(3000)
    });
    await response.json();
    return response.status;
  }
  assert.equal(await profileStatus(), 200);
  user.openid = randomUUID();
  assert.equal(await profileStatus(), 401);
  user = null;
  assert.equal(await profileStatus(), 401);
  config.jwtSecret = '';
  await failure(500, 'LOGIN_FAILED');
});
