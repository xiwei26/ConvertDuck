const AUDIT_JOB_TRACE_PREFIX = 'convertduck:audit:jobtrace:';
const AUDIT_JOB_PREFIX = 'convertduck:audit:job:';

function auditJobKey(jobId) {
  return `${AUDIT_JOB_PREFIX}${jobId}`;
}

function auditJobTraceKey(traceId) {
  return `${AUDIT_JOB_TRACE_PREFIX}${traceId}`;
}

function assertCallbackTokenConfigured(callbackToken) {
  if (!callbackToken) {
    const error = new Error('微信消息回调 Token 未配置');
    error.status = 403;
    throw error;
  }
}

async function registerAuditTrace(redis, { traceId, jobId, ttlSeconds }) {
  await redis.set(auditJobTraceKey(traceId), jobId, 'EX', ttlSeconds);
  await redis.hset(auditJobKey(jobId), traceId, 'pending');
}

function cleanupLocalFiles(fsModule, filePaths) {
  for (const filePath of filePaths) {
    if (!filePath) continue;
    try {
      fsModule.unlinkSync(filePath);
    } catch (e) {
      // Best effort cleanup only.
    }
  }
}

module.exports = {
  AUDIT_JOB_TRACE_PREFIX,
  auditJobKey,
  auditJobTraceKey,
  assertCallbackTokenConfigured,
  registerAuditTrace,
  cleanupLocalFiles
};
