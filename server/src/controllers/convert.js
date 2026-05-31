const fs = require('fs');
const path = require('path');
const Joi = require('joi');
const Queue = require('bull');
const config = require('../config');

const convertQueue = new Queue('convert', config.redisUrl, {
  defaultJobOptions: {
    attempts: 2,
    backoff: {
      type: 'fixed',
      delay: 2000
    },
    timeout: 60000,
    removeOnComplete: { count: 100 },
    removeOnFail: { count: 200 }
  }
});

const IMAGE_MAX_SIZE = 10 * 1024 * 1024;
const VIDEO_MAX_SIZE = 50 * 1024 * 1024;

const allowedImageMime = new Set(['image/jpeg', 'image/png', 'image/webp']);
const allowedVideoMime = new Set(['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/webm']);

const uploadSchema = Joi.object({
  type: Joi.string().valid('image', 'video').required(),
  targetFormat: Joi.string().valid('gif', 'jpg', 'jpeg', 'png', 'webp').required(),
  startTime: Joi.number().min(0).default(0),
  duration: Joi.number().min(0.1).max(60).default(5),
  width: Joi.number().integer().min(120).max(1920).default(480),
  fps: Joi.number().integer().min(1).max(30).default(12)
});

function getSourceFormat(file) {
  return path.extname(file.originalname).replace('.', '').toLowerCase();
}

// 校验上传文件大小、MIME 类型和转换参数，创建 Bull 转换任务。
async function upload(req, res, next) {
  try {
    if (!req.file) {
      return res.status(400).json({ message: '请上传文件' });
    }

    // 单用户单任务：检查是否有活跃或等待中的任务
    const activeJobs = await convertQueue.getJobs(['active', 'waiting']);
    const userHasActiveJob = activeJobs.some(job => job.data.userId === req.user.id);
    if (userHasActiveJob) {
      fs.unlink(req.file.path, () => {});
      return res.status(429).json({ message: '您有正在进行的转换任务，请等待完成后再试' });
    }

    const { value, error } = uploadSchema.validate(req.body);
    if (error) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ message: error.message });
    }

    const isImage = value.type === 'image';
    const allowedMime = isImage ? allowedImageMime : allowedVideoMime;
    const maxSize = isImage ? IMAGE_MAX_SIZE : VIDEO_MAX_SIZE;

    if (!allowedMime.has(req.file.mimetype)) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ message: '不支持的文件类型' });
    }

    if (req.file.size > maxSize) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ message: isImage ? '图片不能超过10MB' : '视频不能超过50MB' });
    }

    if (value.type !== 'video' || value.targetFormat !== 'gif') {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ message: '当前仅支持视频转GIF' });
    }

    const job = await convertQueue.add({
      userId: req.user.id,
      file: {
        path: req.file.path,
        originalName: req.file.originalname,
        size: req.file.size,
        mimetype: req.file.mimetype
      },
      options: {
        type: value.type,
        sourceFormat: getSourceFormat(req.file),
        targetFormat: value.targetFormat,
        startTime: value.startTime,
        duration: value.duration,
        width: value.width,
        fps: value.fps
      }
    });

    return res.status(202).json({
      taskId: String(job.id),
      status: 'queued'
    });
  } catch (error) {
    return next(error);
  }
}

// 查询任务状态和转换进度。
async function status(req, res, next) {
  try {
    const job = await convertQueue.getJob(req.params.taskId);
    if (!job || job.data.userId !== req.user.id) {
      return res.status(404).json({ message: '任务不存在' });
    }

    const state = await job.getState();
    return res.json({
      taskId: String(job.id),
      status: state,
      progress: job.progress(),
      failedReason: job.failedReason || null,
      result: job.returnvalue || null
    });
  } catch (error) {
    return next(error);
  }
}

// 只允许任务所属用户下载转换后的文件。
async function download(req, res, next) {
  try {
    const job = await convertQueue.getJob(req.params.taskId);
    if (!job || job.data.userId !== req.user.id) {
      return res.status(404).json({ message: '任务不存在' });
    }

    const state = await job.getState();
    const result = job.returnvalue;
    if (state !== 'completed' || !result || !result.outputPath) {
      return res.status(400).json({ message: '任务尚未完成' });
    }

    if (!fs.existsSync(result.outputPath)) {
      return res.status(404).json({ message: '文件已过期' });
    }

    return res.download(result.outputPath, result.fileName || path.basename(result.outputPath));
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  upload,
  status,
  download
};
