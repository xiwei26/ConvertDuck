const assert = require('assert');
const test = require('node:test');

const {
  assertCallbackTokenConfigured,
  registerAuditTrace,
  cleanupLocalFiles
} = require('./videoAudit');

test('registerAuditTrace writes callback lookup before marking trace pending', async () => {
  const calls = [];
  const redis = {
    async set(key, value, mode, ttl) {
      calls.push(['set', key, value, mode, ttl]);
    },
    async hset(key, field, value) {
      calls.push(['hset', key, field, value]);
    }
  };

  await registerAuditTrace(redis, {
    traceId: 'trace-1',
    jobId: 'job-7',
    ttlSeconds: 1800
  });

  assert.deepStrictEqual(calls, [
    ['set', 'convertduck:audit:jobtrace:trace-1', 'job-7', 'EX', 1800],
    ['hset', 'convertduck:audit:job:job-7', 'trace-1', 'pending']
  ]);
});

test('assertCallbackTokenConfigured rejects missing callback token', () => {
  assert.throws(
    () => assertCallbackTokenConfigured(''),
    /微信消息回调 Token 未配置/
  );
});

test('cleanupLocalFiles attempts every provided local file', () => {
  const removed = [];
  cleanupLocalFiles(
    {
      unlinkSync(filePath) {
        removed.push(filePath);
        if (filePath === 'missing.jpg') {
          throw new Error('missing');
        }
      }
    },
    ['frame.jpg', null, 'missing.jpg', 'audio.mp3']
  );

  assert.deepStrictEqual(removed, ['frame.jpg', 'missing.jpg', 'audio.mp3']);
});
