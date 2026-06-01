const crypto = require('crypto');

const RISKY_MESSAGE = '图片含违规信息';
const TOKEN_ERROR_CODES = new Set([40001, 40014, 41001, 42001]);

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

module.exports = {
  RISKY_MESSAGE,
  assertImageContentSafe,
  createAuditMediaToken,
  verifyAuditMediaToken,
  shouldRefreshAccessToken
};
