const crypto = require('crypto');
const Redis = require('ioredis');

const RISKY_MESSAGE = '图片含违规信息';
const TOKEN_ERROR_CODES = new Set([40001, 40014, 41001, 42001]);

// 批量审核 Redis 配置
let redis;
const AUDIT_BATCH_KEY = 'convertduck:audit:batch:';
const AUDIT_TRACE_MAP_KEY = 'convertduck:audit:trace:';
const AUDIT_TTL = 86400; // 24 小时

function ensureRedis() {
  if (!redis) {
    const config = require('../config');
    redis = new Redis(config.redisUrl);
  }
  return redis;
}

function createHttpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function isRiskyResult(data) {
  if (!data) return false;
  if (data.errcode === 87014) return true;

  const suggest = data.result && data.result.suggest;
  return suggest === 'risky' || suggest === 'review';
}

function assertImageContentSafe(data) {
  if (isRiskyResult(data)) {
    throw createHttpError(400, RISKY_MESSAGE);
  }
}

function shouldRefreshAccessToken(data) {
  return Boolean(data && TOKEN_ERROR_CODES.has(data.errcode));
}

function createAuditMediaToken(filename, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(filename)
    .digest('hex');
}

function verifyAuditMediaToken(filename, token, secret) {
  if (!token) return false;

  const expected = createAuditMediaToken(filename, secret);
  const expectedBuffer = Buffer.from(expected, 'hex');
  const tokenBuffer = Buffer.from(token, 'hex');
  return expectedBuffer.length === tokenBuffer.length
    && crypto.timingSafeEqual(expectedBuffer, tokenBuffer);
}

// --- 批量审核追踪 ---

// 创建批量审核记录
async function createAuditBatch(batchId, userId, s3Key, fileNames) {
  const r = ensureRedis();
  const batch = {
    userId,
    s3Key,
    fileNames,
    totalItems: 0,
    receivedResults: 0,
    risky: false,
    decided: false
  };
  await r.set(`${AUDIT_BATCH_KEY}${batchId}`, JSON.stringify(batch), 'EX', AUDIT_TTL);
}

// 向批量审核中添加一个审核项，记录 trace_id 映射
async function addAuditBatchItem(batchId, traceId) {
  const r = ensureRedis();
  const raw = await r.get(`${AUDIT_BATCH_KEY}${batchId}`);
  if (!raw) return;

  const batch = JSON.parse(raw);
  batch.totalItems++;
  await r.set(`${AUDIT_BATCH_KEY}${batchId}`, JSON.stringify(batch), 'KEEPTTL');
  // 反向索引：trace_id → batchId
  await r.set(`${AUDIT_TRACE_MAP_KEY}${traceId}`, batchId, 'EX', AUDIT_TTL);
}

// 处理批量审核回调：记录结果，当所有项都返回时返回批量结果
// 返回值：{ batchId, userId, s3Key, allDone, isRisky } 或 null
async function recordBatchResult(traceId, suggest) {
  const r = ensureRedis();

  // 通过 trace_id 反查 batchId
  const batchId = await r.get(`${AUDIT_TRACE_MAP_KEY}${traceId}`);
  if (!batchId) return null;

  const raw = await r.get(`${AUDIT_BATCH_KEY}${batchId}`);
  if (!raw) return null;

  const batch = JSON.parse(raw);
  batch.receivedResults++;

  if (suggest === 'risky' || suggest === 'review') {
    batch.risky = true;
  }

  // 所有审核项已返回
  if (batch.receivedResults >= batch.totalItems && !batch.decided) {
    batch.decided = true;
    await r.set(`${AUDIT_BATCH_KEY}${batchId}`, JSON.stringify(batch), 'KEEPTTL');

    return {
      batchId,
      userId: batch.userId,
      s3Key: batch.s3Key,
      allDone: true,
      isRisky: batch.risky
    };
  }

  await r.set(`${AUDIT_BATCH_KEY}${batchId}`, JSON.stringify(batch), 'KEEPTTL');
  return { batchId, userId: batch.userId, s3Key: batch.s3Key, allDone: false, isRisky: false };
}

// 清理批量审核记录及所有 trace 映射
async function cleanupAuditBatch(batchId) {
  const r = ensureRedis();
  await r.del(`${AUDIT_BATCH_KEY}${batchId}`);
  // trace 映射由 TTL 自动过期，无需手动清理
}

module.exports = {
  RISKY_MESSAGE,
  assertImageContentSafe,
  createAuditMediaToken,
  verifyAuditMediaToken,
  shouldRefreshAccessToken,
  createAuditBatch,
  addAuditBatchItem,
  recordBatchResult,
  cleanupAuditBatch
};
