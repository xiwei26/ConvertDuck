const fs = require('fs');
const Queue = require('bull');
const Redis = require('ioredis');
const config = require('../config');
const knex = require('../models/knex');
const converter = require('../services/converter');

const convertQueue = new Queue('convert', config.redisUrl, {
  defaultJobOptions: {
    attempts: 2,
    backoff: {
      type: 'fixed',
      delay: 2000
    },
    timeout: 120000,
    removeOnComplete: false,
    removeOnFail: false
  }
});

const redis = new Redis(config.redisUrl);

// Bull Worker：单用户同时只允许 1 个任务，失败自动重试 1 次。
convertQueue.process(1, async (job) => {
  const lockKey = `convertduck:lock:user:${job.data.userId}`;
  const locked = await redis.set(lockKey, String(job.id), 'NX', 'EX', 120);

  if (!locked) {
    throw new Error('同一用户同时只能处理一个任务');
  }

  try {
    await job.progress(5);

    const { type } = job.data.options;

    let result;

    if (type === 'video') {
      // 视频转换：使用 FFmpeg
      result = await converter.videoToGif(job.data.file.path, job.data.options, async (progress) => {
        await job.progress(Math.max(5, Math.min(progress, 95)));
      });
    } else if (type === 'document') {
      // 文档转换：使用 LibreOffice / pdf-lib
      result = await converter.convertDocument(job.data.file.path, job.data.options, async (progress) => {
        await job.progress(Math.max(5, Math.min(progress, 95)));
      });
    } else {
      throw new Error(`不支持的转换类型: ${type}`);
    }

    await knex.transaction(async (trx) => {
      await trx('conversion_history').insert({
        user_id: job.data.userId,
        type: job.data.options.type,
        source_format: job.data.options.sourceFormat,
        target_format: job.data.options.targetFormat,
        file_size: job.data.file.size,
        status: 'success'
      });

      await trx('users')
        .where({ id: job.data.userId })
        .increment('total_conversions', 1)
        .update({ updated_at: trx.fn.now() });
    });

    await job.progress(100);

    return result;
  } catch (error) {
    const isFinalAttempt = job.attemptsMade + 1 >= (job.opts.attempts || 1);
    if (isFinalAttempt) {
      await knex('conversion_history').insert({
        user_id: job.data.userId,
        type: job.data.options.type,
        source_format: job.data.options.sourceFormat,
        target_format: job.data.options.targetFormat,
        file_size: job.data.file.size,
        status: 'failed'
      });
    }
    throw error;
  } finally {
    // 无论成功或失败，都清理原始上传文件
    fs.unlink(job.data.file.path, () => {});
    await redis.del(lockKey);
  }
});

convertQueue.on('failed', (job, error) => {
  // 记录失败原因，方便通过队列日志排查问题。
  console.error(`转换任务失败 taskId=${job && job.id}:`, error.message);
});

console.log('转转鸭转换 Worker 已启动');
