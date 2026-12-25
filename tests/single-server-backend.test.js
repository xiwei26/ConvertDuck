const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const dotenv = require('../server/node_modules/dotenv');
const { apps } = require('../server/ecosystem.config');

const server = path.resolve(__dirname, '../server');
const example = dotenv.parse(fs.readFileSync(path.join(server, '.env.example')));

// 每次用独立进程加载配置，不读取开发机的 server/.env，也不连接服务。
function run(code, env) {
  return spawnSync(process.execPath, ['-e', "require('dotenv').config = () => ({});\n" + code], {
    cwd: server,
    env,
    encoding: 'utf8',
    timeout: 5000
  });
}

function readSettings(env) {
  const result = run(`
    const config = require('./src/config');
    const migrations = require('./knexfile');
    const assert = require('node:assert/strict');
    for (const name of ['production', 'development']) {
      assert.deepEqual(migrations[name].connection, config.db);
    }
    console.log(JSON.stringify({
      api: config.apiHost, db: config.db.host, port: config.db.port,
      redis: config.redisUrl, roles: config.workerRoles,
      storage: config.s3.internalEndpoint, publicUrl: config.s3.publicUrl
    }));
  `, env);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

const expected = {
  api: '127.0.0.1', db: '127.0.0.1', port: 3306,
  redis: 'redis://127.0.0.1:6379', roles: ['document', 'video'],
  storage: 'http://127.0.0.1:9000', publicUrl: 'https://files.xiwei1993.xyz'
};
assert.deepEqual(readSettings(example), expected);
for (const oldHost of [{}, { WORKER_ROLES: '' }, { WORKER_ROLES: ' , ' }]) {
  assert.deepEqual(readSettings({ NODE_ENV: 'production', ...oldHost }), expected);
}
assert.deepEqual(readSettings({
  ...example,
  WORKER_ROLES: 'document, video,document',
  DB_PORT: '3307',
  S3_INTERNAL_ENDPOINT: 'http://127.0.0.1:9100'
}), { ...expected, port: 3307, storage: 'http://127.0.0.1:9100' });

assert.deepEqual(apps.map(({ name }) => name), ['convertduck-api', 'convertduck-worker']);
assert.deepEqual(apps.map(({ script }) => script), ['./src/app.js', './src/workers/convertWorker.js']);
for (const app of apps) {
  assert.equal(app.cwd, server);
  assert.equal(app.instances, 1);
  assert.equal(app.exec_mode, 'fork');
  assert.ok(fs.existsSync(path.resolve(app.cwd, app.script)));
}

const stale = run("require('./src/scripts/checkBackend')", {
  ...example,
  REDIS_URL: 'redis://:sample-value@old-node.invalid:6379',
  S3_INTERNAL_ENDPOINT: 'http://old-node.invalid:9000'
});
assert.equal(stale.status, 1);
assert.match(stale.stderr, /REDIS_URL/);
assert.match(stale.stderr, /S3_INTERNAL_ENDPOINT/);
assert.doesNotMatch(stale.stderr, /sample-value/);

console.log('single server configuration ok');
