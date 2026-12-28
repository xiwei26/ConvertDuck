const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { createRequire } = require('node:module');
const load = createRequire(require.resolve('../server/package.json'));
const { BASE_URL, STORAGE_URL } = require('../utils/request');

// 在本机验证真实路由、认证中间件和预签名。数据库与对象存储均使用隔离数据。
Object.assign(process.env, {
  JWT_SECRET: randomBytes(32).toString('hex'),
  PUBLIC_BASE_URL: BASE_URL + '/',
  S3_ACCESS_KEY: randomBytes(8).toString('hex'),
  S3_SECRET_KEY: randomBytes(32).toString('hex'),
  S3_BUCKET: 'testbucket',
  S3_PUBLIC_URL: STORAGE_URL,
  S3_INTERNAL_ENDPOINT: 'http://127.0.0.1:9000'
});
const row = {
  user_id: 5, type: 'document', source_format: 'pdf', target_format: 'png',
  status: 'success', output_key: 'outputs/5/file.zip', output_filename: 'pages.zip',
  created_at: new Date()
};
const day = 24 * 60 * 60 * 1000;
const rows = [
  { ...row, id: 1 },
  { ...row, id: 2, status: 'failed' },
  { ...row, id: 3, created_at: new Date(Date.now() - day) },
  { ...row, id: 4, output_key: null, output_filename: null },
  { ...row, id: 5, output_key: 'outputs/55/private.zip' },
  { ...row, id: 6, output_key: 'outputs/5/missing.zip' },
  { ...row, id: 7, created_at: new Date(Date.now() - day + 60000) },
  { ...row, id: 8, user_id: 55, output_key: 'outputs/55/private.zip' }
];

const knexPath = load.resolve('./src/models/knex');
require.cache[knexPath] = {
  loaded: true,
  exports: (table) => ({
    where(filter) {
      assert.equal(table, 'conversion_history');
      const matching = rows.filter((item) => Object.keys(filter).every((key) => item[key] === filter[key]));
      return {
        first: () => matching[0],
        orderBy: () => ({ limit: (n) => matching.slice(0, n) })
      };
    }
  })
};
const { S3Client, HeadObjectCommand } = load('@aws-sdk/client-s3');
let headCount = 0;
S3Client.prototype.send = async function send(command) {
  assert.ok(command instanceof HeadObjectCommand);
  headCount++;
  if (command.input.Key === 'outputs/5/missing.zip') {
    throw Object.assign(new Error(), { $metadata: { httpStatusCode: 404 } });
  }
  return {};
};

async function testHistoryPage(items, downloadUrl) {
  let page;
  let route;
  let login = false;
  global.Page = (definition) => {
    page = definition;
    page.setData = (change) => Object.assign(page.data, change);
  };
  global.getApp = () => ({ ensureLogin: async () => { login = true; } });
  global.wx = {
    getStorageSync: () => '',
    request({ url, success }) {
      assert.equal(login, true);
      assert.equal(url, BASE_URL + '/api/user/history?limit=10');
      success({ statusCode: 200, data: { items } });
    },
    navigateTo({ url, complete }) { route = url; complete(); },
    showToast() {}
  };
  require('../pages/history/history');
  await page.fetchHistory();
  assert.equal(page.data.loadFailed, false);
  assert.equal(page.data.records[0].statusText, '重新下载');
  assert.equal(page.data.records[1].statusText, '转换失败');
  assert.equal(page.data.records[2].statusText, '已过期');
  assert.equal(page.data.records[3].statusText, '仅记录');
  for (const index of [1, 2, 3, 4]) page.openRecord({ currentTarget: { dataset: { index } } });
  assert.equal(route, undefined);
  page.openRecord({ currentTarget: { dataset: { index: 0 } } });
  const query = new URL(route, BASE_URL).searchParams;
  assert.equal(query.get('format'), 'zip');
  assert.equal(query.get('url'), BASE_URL + '/api/user/history/1/download');
  assert.doesNotMatch(route, /X-Amz|token/i);

  // 结果页重新获取签名，只有请求业务 API 时附带登录凭证。
  require('../pages/result/result');
  page.onLoad(Object.fromEntries(query));
  assert.equal(page.data.isDocument, true);
  const token = randomBytes(12).toString('hex');
  wx.getStorageSync = () => token;
  wx.request = ({ url, header, success }) => {
    assert.equal(url, query.get('url'));
    assert.equal(header.Authorization, 'Bearer ' + token);
    success({ statusCode: 200, data: { downloadUrl, fileName: 'pages.zip' } });
  };
  wx.downloadFile = ({ url, header, success, complete }) => {
    assert.equal(url, downloadUrl);
    assert.equal(header.Authorization, '');
    success({ statusCode: 200, tempFilePath: 'wxfile://tmp/pages.zip' });
    complete();
  };
  assert.equal(await page.downloadToTempFile(page.data.fileUrl), 'wxfile://tmp/pages.zip');
}

async function main() {
  const app = load('express')();
  app.use('/api/user', load('./src/routes/user'));
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const endpoint = `http://127.0.0.1:${server.address().port}/api/user/history`;
    const jwt = load('jsonwebtoken').sign({ id: 5 }, process.env.JWT_SECRET);
    const get = (path) => fetch(endpoint + path, { headers: { Authorization: 'Bearer ' + jwt } });
    assert.equal((await fetch(endpoint + '/1/download')).status, 401);
    const { items } = await (await get('')).json();
    assert.equal(items.length, 7);
    assert.equal(items[0].outputFormat, 'zip');
    assert.equal(items[0].targetFormat, 'png');
    assert.ok(items.slice(1, 5).every((item) => !item.downloadUrl));
    assert.doesNotMatch(JSON.stringify(items), /outputs\/|X-Amz-/);
    assert.equal((await get('/8/download')).status, 404);
    for (const id of [2, 3, 4, 5]) assert.equal((await get('/' + id + '/download')).status, 410);
    assert.equal(headCount, 0);
    assert.equal((await get('/6/download')).status, 410);
    const response = await get('/1/download');
    assert.match(response.headers.get('cache-control'), /no-store/);
    const { downloadUrl, fileName } = await response.json();
    assert.equal(fileName, 'pages.zip');
    const signed = new URL(downloadUrl);
    assert.equal(signed.pathname, '/testbucket/outputs/5/file.zip');
    assert.equal(signed.searchParams.get('X-Amz-Expires'), '300');
    assert.ok(signed.searchParams.has('X-Amz-Signature'));
    const nearExpiry = await (await get('/7/download')).json();
    const ttl = Number(new URL(nearExpiry.downloadUrl).searchParams.get('X-Amz-Expires'));
    assert.ok(ttl > 0 && ttl <= 60);
    await testHistoryPage(items, downloadUrl);
    console.log('history download checks ok');
  } finally {
    server.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
