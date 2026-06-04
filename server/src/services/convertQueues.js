const Queue = require('bull');
const config = require('../config');

const queueNames = {
  document: 'convert:document',
  video: 'convert:video'
};

const defaultJobOptions = {
  attempts: 2,
  backoff: {
    type: 'fixed',
    delay: 2000
  },
  timeout: 180000,
  removeOnComplete: { count: 100 },
  removeOnFail: { count: 200 }
};

function createQueue(type) {
  return new Queue(queueNames[type], config.redisUrl, {
    defaultJobOptions
  });
}

const queues = {
  document: createQueue('document'),
  video: createQueue('video')
};

function getQueueForType(type) {
  return queues[type] || null;
}

function getAllQueues() {
  return Object.values(queues);
}

function buildTaskId(type, jobId) {
  return `${type}:${jobId}`;
}

function parseTaskId(taskId) {
  const value = String(taskId || '');
  const separatorIndex = value.indexOf(':');
  if (separatorIndex === -1) {
    return { type: null, jobId: value };
  }

  return {
    type: value.slice(0, separatorIndex),
    jobId: value.slice(separatorIndex + 1)
  };
}

async function findJobByTaskId(taskId) {
  const parsed = parseTaskId(taskId);
  if (parsed.type) {
    const queue = getQueueForType(parsed.type);
    if (!queue) return null;
    const job = await queue.getJob(parsed.jobId);
    return job ? { type: parsed.type, job } : null;
  }

  for (const [type, queue] of Object.entries(queues)) {
    const job = await queue.getJob(parsed.jobId);
    if (job) return { type, job };
  }

  return null;
}

async function userHasActiveJob(userId) {
  const queueJobs = await Promise.all(
    getAllQueues().map((queue) => queue.getJobs(['active', 'waiting', 'delayed']))
  );
  return queueJobs.flat().some((job) => job.data.userId === userId);
}

module.exports = {
  queueNames,
  defaultJobOptions,
  queues,
  getQueueForType,
  getAllQueues,
  buildTaskId,
  parseTaskId,
  findJobByTaskId,
  userHasActiveJob
};
