const fs = require('fs');
const path = require('path');
const os = require('os');
const { v4: uuidv4 } = require('uuid');
const Redis = require('ioredis');
const config = require('../config');
const knex = require('../models/knex');
const converter = require('../services/converter');
const storage = require('../services/storage');
const { queues, queueNames, defaultJobOptions } = require('../services/convertQueues');

const redis = new Redis(config.redisUrl);
const workerIdentity = {
  hostname: os.hostname(),
  pid: process.pid
};

fs.mkdirSync(config.uploadDir, { recursive: true });
fs.mkdirSync(config.outputDir, { recursive: true });

const outputMimeByExt = {
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.zip': 'application/zip',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
};

function removeFile(filePath) {
  if (filePath) {
    fs.unlink(filePath, () => {});
  }
}

function safeBaseName(name) {
  return path.basename(name || `upload-${uuidv4()}`);
}

function workerInputPath(job) {
  const queueSlug = job.queue.name.replace(/[^a-z0-9_-]+/gi, '-');
  return path.join(config.uploadDir, `${queueSlug}-${job.id}-${safeBaseName(job.data.file.originalName)}`);
}

function outputKeyFor(job, result) {
  const ext = path.extname(result.fileName || result.outputPath || '');
  return `outputs/${job.data.userId}/${uuidv4()}${ext}`;
}

function outputMime(fileName) {
  return outputMimeByExt[path.extname(fileName || '').toLowerCase()] || 'application/octet-stream';
}

function workerTaskId(job) {
  return `${job.data.options.type}:${job.id}`;
}

function logWorkerJob(message, job, extra = {}) {
  const payload = {
    ...workerIdentity,
    queue: job.queue.name,
    jobId: job.id,
    taskId: workerTaskId(job),
    userId: job.data.userId,
    sourceFormat: job.data.options.sourceFormat,
    targetFormat: job.data.options.targetFormat,
    ...extra
  };
  console.log(message, payload);
}

async function recordHistory(job, status) {
  await knex('conversion_history').insert({
    user_id: job.data.userId,
    type: job.data.options.type,
    source_format: job.data.options.sourceFormat,
    target_format: job.data.options.targetFormat,
    file_size: job.data.file.size,
    status
  });
}

async function recordSuccess(job, s3Key, fileName) {
  await knex.transaction(async (trx) => {
    await trx('conversion_history').insert({
      user_id: job.data.userId,
      type: job.data.options.type,
      source_format: job.data.options.sourceFormat,
      target_format: job.data.options.targetFormat,
      file_size: job.data.file.size,
      output_key: s3Key,
      output_filename: fileName,
      status: 'success'
    });

    await trx('users')
      .where({ id: job.data.userId })
      .increment('total_conversions', 1)
      .update({ updated_at: trx.fn.now() });
  });
}

async function prepareInput(job) {
  if (!job.data.file.s3Key) {
    return {
      inputPath: job.data.file.path,
      shouldRemove: Boolean(job.data.file.path)
    };
  }

  const inputPath = workerInputPath(job);
  await storage.downloadToFile(job.data.file.s3Key, inputPath);
  return {
    inputPath,
    shouldRemove: true
  };
}

async function prepareMergeInputs(job) {
  const inputS3Keys = job.data.inputS3Keys || [];
  const localPaths = [];

  for (let i = 0; i < inputS3Keys.length; i++) {
    const localPath = path.join(config.uploadDir, `merge-${job.id}-${i}-${uuidv4()}.pdf`);
    await storage.downloadToFile(inputS3Keys[i], localPath);
    localPaths.push(localPath);
  }

  return localPaths;
}

async function convertByType(job, inputPath) {
  const { type, operation } = job.data.options;

  if (type === 'video') {
    return converter.videoToGif(inputPath, job.data.options, async (progress) => {
      await job.progress(Math.max(5, Math.min(progress, 95)));
    });
  }

  if (type === 'document') {
    if (operation === 'pdf_split') {
      return converter.pdfSplit(inputPath, job.data.options, async (progress) => {
        await job.progress(Math.max(5, Math.min(progress, 95)));
      });
    }

    if (operation === 'pdf_merge') {
      const mergePaths = await prepareMergeInputs(job);
      try {
        return await converter.pdfMerge(mergePaths, job.data.options, async (progress) => {
          await job.progress(Math.max(5, Math.min(progress, 95)));
        });
      } finally {
        mergePaths.forEach(removeFile);
      }
    }

    return converter.convertDocument(inputPath, job.data.options, async (progress) => {
      await job.progress(Math.max(5, Math.min(progress, 95)));
    });
  }

  throw new Error(`不支持的转换类型: ${type}`);
}

async function handleConvertJob(job) {
  const lockKey = `convertduck:lock:user:${job.data.userId}`;
  const locked = await redis.set(lockKey, String(job.id), 'NX', 'EX', 240);
  let preparedInput = null;
  let result = null;

  if (!locked) {
    throw new Error('同一用户同时只能处理一个任务');
  }

  try {
    logWorkerJob('转换任务开始', job);
    await job.progress(5);

    const isMerge = job.data.options.operation === 'pdf_merge';
    if (!isMerge) {
      preparedInput = await prepareInput(job);
    }

    result = await convertByType(job, preparedInput ? preparedInput.inputPath : null);
    const s3Key = outputKeyFor(job, result);

    await storage.uploadLocalFile(s3Key, result.outputPath, outputMime(result.fileName));
    await recordSuccess(job, s3Key, result.fileName);
    await job.progress(100);
    logWorkerJob('转换任务完成', job, { outputKey: s3Key, fileName: result.fileName });

    return {
      s3Key,
      fileName: result.fileName
    };
  } catch (error) {
    const isFinalAttempt = job.attemptsMade + 1 >= (job.opts.attempts || 1);
    if (isFinalAttempt) {
      await recordHistory(job, 'failed');
    }
    throw error;
  } finally {
    if (preparedInput && preparedInput.shouldRemove) {
      removeFile(preparedInput.inputPath);
    }
    if (result && result.outputPath) {
      removeFile(result.outputPath);
    }
    await redis.del(lockKey);
  }
}

function startQueueProcessor(role) {
  const queue = queues[role];
  if (!Object.hasOwn(queues, role)) {
    throw new Error('WORKER_ROLES 只支持 document 和 video');
  }

  queue.process(1, handleConvertJob);
  queue.on('failed', (job, error) => {
    if (job) {
      logWorkerJob('转换任务失败', job, { error: error.message });
      return;
    }
    console.error('转换任务失败', { ...workerIdentity, queue: queue.name, error: error.message });
  });
}

config.workerRoles.forEach(startQueueProcessor);

// 单机更新时先停止取新任务，等正在转换的文件写回存储，再释放连接。
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  try {
    await Promise.all(Object.values(queues).map((queue) => queue.close()));
    await Promise.all([redis.quit(), knex.destroy()]);
  } catch {
    console.error('Worker 关闭失败，请检查队列和数据库连接');
    process.exitCode = 1;
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

console.log('转换鸭转换 Worker 已启动', {
  ...workerIdentity,
  roles: config.workerRoles,
  queues: queueNames,
  timeout: defaultJobOptions.timeout
});
