const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const Joi = require('joi');
const Queue = require('bull');
const config = require('../config');
const wechat = require('../services/wechat');
const {
  createAuditMediaToken,
  verifyAuditMediaToken
} = require('../utils/wechatContentSecurity');

const convertQueue = new Queue('convert', config.redisUrl, {
  defaultJobOptions: {
    attempts: 2,
    backoff: {
      type: 'fixed',
      delay: 2000
    },
    timeout: 120000,
    removeOnComplete: { count: 100 },
    removeOnFail: { count: 200 }
  }
});

const IMAGE_MAX_SIZE = 10 * 1024 * 1024;
const VIDEO_MAX_SIZE = 50 * 1024 * 1024;
const DOC_MAX_SIZE = 20 * 1024 * 1024;

const allowedImageMime = new Set(['image/jpeg', 'image/png', 'image/webp']);
const allowedVideoMime = new Set(['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/webm']);
const allowedDocMime = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'
]);

// 文档扩展名 → MIME 映射（用于分片上传合并时推断 MIME）
const docExtToMime = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};

const uploadSchema = Joi.object({
  type: Joi.string().valid('image', 'video', 'document').required(),
  sourceFormat: Joi.string().when('type', {
    is: 'document',
    then: Joi.string().valid('pdf', 'png', 'jpg', 'jpeg', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx').required(),
    otherwise: Joi.optional()
  }),
  targetFormat: Joi.string().required(),
  startTime: Joi.number().min(0).default(0),
  duration: Joi.number().min(0.1).max(60).default(5),
  width: Joi.number().integer().min(120).max(1920).default(480),
  fps: Joi.number().integer().min(1).max(30).default(12),
  pageSize: Joi.string().valid('default', 'a4', 'letter').default('default')
});

function getSourceFormat(file) {
  return path.extname(file.originalname).replace('.', '').toLowerCase();
}

function getAuditMediaUrl(file) {
  const token = createAuditMediaToken(file.filename, config.jwtSecret);
  return `${config.publicBaseUrl}/api/convert/audit-media/${encodeURIComponent(file.filename)}?token=${token}`;
}

// 校验上传文件大小、MIME 类型和转换参数，创建 Bull 转换任务。
async function upload(req, res, next) {
  try {
    if (!req.file) {
      return res.status(400).json({ message: '请上传文件' });
    }
    return await createConvertJob(req, res, req.file);
  } catch (error) {
    return next(error);
  }
}

// 图片功能审核：先调用微信内容安全接口，安全后小程序才继续本地转换。
async function checkImage(req, res, next) {
  try {
    if (!req.file) {
      return res.status(400).json({ message: '请上传图片' });
    }

    if (!allowedImageMime.has(req.file.mimetype)) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ message: '不支持的图片类型' });
    }

    if (req.file.size > IMAGE_MAX_SIZE) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ message: '图片不能超过10MB' });
    }

    await wechat.checkImageContent(req.file.path);
    fs.unlink(req.file.path, () => {});
    return res.json({ safe: true });
  } catch (error) {
    if (req.file && req.file.path) fs.unlink(req.file.path, () => {});
    return next(error);
  }
}

async function auditMedia(req, res, next) {
  try {
    const filename = path.basename(req.params.filename || '');
    if (!filename || filename !== req.params.filename) {
      return res.status(400).json({ message: '无效文件' });
    }

    if (!verifyAuditMediaToken(filename, req.query.token, config.jwtSecret)) {
      return res.status(403).json({ message: '无权访问' });
    }

    const filePath = path.join(config.uploadDir, filename);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ message: '文件不存在' });
    }

    return res.sendFile(filePath);
  } catch (error) {
    return next(error);
  }
}

// 接收单个分片，写入 chunks/{fileId}/{chunkIndex} 文件。
async function uploadChunk(req, res, next) {
  try {
    if (!req.file) {
      return res.status(400).json({ message: '请上传分片' });
    }

    const { fileId, chunkIndex } = req.body;
    if (!fileId || chunkIndex === undefined) {
      return res.status(400).json({ message: '缺少分片信息' });
    }

    const chunksDir = path.join(config.uploadDir, 'chunks', fileId);
    fs.mkdirSync(chunksDir, { recursive: true });

    // 将缓冲区内容写入目标位置
    const destPath = path.join(chunksDir, `chunk_${chunkIndex}`);
    fs.writeFileSync(destPath, req.file.buffer);

    return res.json({ message: '分片上传成功', chunkIndex: Number(chunkIndex) });
  } catch (error) {
    return next(error);
  }
}

// 合并所有分片为完整文件，然后创建转换任务。
async function uploadMerge(req, res, next) {
  try {
    const { fileId, totalChunks, originalName, type, targetFormat, sourceFormat, startTime, duration, width, fps, pageSize } = req.body;
    if (!fileId || !totalChunks) {
      return res.status(400).json({ message: '缺少合并信息' });
    }

    const chunksDir = path.join(config.uploadDir, 'chunks', fileId);
    if (!fs.existsSync(chunksDir)) {
      return res.status(400).json({ message: '分片目录不存在' });
    }

    // 读取并合并所有分片
    const ext = path.extname(originalName || 'file').toLowerCase();
    const mergedFilename = `${uuidv4()}${ext}`;
    const mergedPath = path.join(config.uploadDir, mergedFilename);

    const writeStream = fs.createWriteStream(mergedPath);
    let totalSize = 0;

    for (let i = 0; i < Number(totalChunks); i++) {
      const chunkPath = path.join(chunksDir, `chunk_${i}`);
      if (!fs.existsSync(chunkPath)) {
        writeStream.close();
        fs.unlink(mergedPath, () => {});
        return res.status(400).json({ message: `分片 ${i} 缺失` });
      }
      const chunkData = fs.readFileSync(chunkPath);
      writeStream.write(chunkData);
      totalSize += chunkData.length;
    }

    writeStream.end();
    await new Promise((resolve, reject) => {
      writeStream.on('finish', resolve);
      writeStream.on('error', reject);
    });

    // 清理分片目录
    fs.rmSync(chunksDir, { recursive: true, force: true });

    // 推断 MIME 类型
    let mimetype = 'application/octet-stream';
    if (ext === '.mp4') mimetype = 'video/mp4';
    else if (ext === '.mov') mimetype = 'video/quicktime';
    else if (docExtToMime[ext]) mimetype = docExtToMime[ext];

    // 构造与 multer 类似的 file 对象以便复用转换逻辑
    const mergedFile = {
      path: mergedPath,
      originalname: originalName || `file${ext}`,
      mimetype,
      size: totalSize,
      filename: mergedFilename
    };

    // 模拟 req.file
    req.file = mergedFile;

    req.body = {
      type,
      sourceFormat,
      targetFormat,
      startTime,
      duration,
      width,
      fps,
      pageSize
    };

    return await createConvertJob(req, res, mergedFile);
  } catch (error) {
    return next(error);
  }
}

// 校验并创建转换任务（原有 upload 的逻辑提取为公共函数）
async function createConvertJob(req, res, file) {
  try {
    // 单用户单任务：检查是否有活跃或等待中的任务
    const activeJobs = await convertQueue.getJobs(['active', 'waiting']);
    const userHasActiveJob = activeJobs.some(job => job.data.userId === req.user.id);
    if (userHasActiveJob) {
      fs.unlink(file.path, () => {});
      return res.status(429).json({ message: '您有正在进行的转换任务，请等待完成后再试' });
    }

    const { value, error } = uploadSchema.validate(req.body);
    if (error) {
      fs.unlink(file.path, () => {});
      return res.status(400).json({ message: error.message });
    }

    const isImage = value.type === 'image';
    const isVideo = value.type === 'video';
    const isDoc = value.type === 'document';

    // 校验 MIME 类型
    let allowedMime;
    let maxSize;
    if (isImage) {
      allowedMime = allowedImageMime;
      maxSize = IMAGE_MAX_SIZE;
    } else if (isVideo) {
      allowedMime = allowedVideoMime;
      maxSize = VIDEO_MAX_SIZE;
    } else if (isDoc) {
      allowedMime = allowedDocMime;
      maxSize = DOC_MAX_SIZE;
    }

    if (!allowedMime.has(file.mimetype)) {
      fs.unlink(file.path, () => {});
      return res.status(400).json({ message: '不支持的文件类型' });
    }

    if (file.size > maxSize) {
      fs.unlink(file.path, () => {});
      const sizeLabel = isImage ? '10MB' : isVideo ? '50MB' : '20MB';
      return res.status(400).json({ message: `文件不能超过${sizeLabel}` });
    }

    // 视频转换目前仅支持转 GIF
    if (isVideo && value.targetFormat !== 'gif') {
      fs.unlink(file.path, () => {});
      return res.status(400).json({ message: '当前仅支持视频转GIF' });
    }

    let securityAudit = null;
    if (isVideo) {
      securityAudit = await wechat.submitMediaContentCheck({
        mediaUrl: getAuditMediaUrl(file),
        mediaType: config.wx.videoMediaType,
        openid: req.user.openid
      });
    }

    // 文档转换校验
    if (isDoc) {
      const sourceFormat = value.sourceFormat || getSourceFormat(file);
      const validConversions = {
        pdf: ['docx', 'png', 'jpg'],
        png: ['pdf'],
        jpg: ['pdf'],
        jpeg: ['pdf'],
        doc: ['pdf'],
        docx: ['pdf'],
        xls: ['pdf'],
        xlsx: ['pdf'],
        ppt: ['pdf'],
        pptx: ['pdf']
      };
      const allowed = validConversions[sourceFormat];
      if (!allowed || !allowed.includes(value.targetFormat)) {
        fs.unlink(file.path, () => {});
        return res.status(400).json({ message: `暂不支持 ${sourceFormat} 转 ${value.targetFormat}` });
      }
    }

    const job = await convertQueue.add({
      userId: req.user.id,
      file: {
        path: file.path,
        originalName: file.originalname,
        size: file.size,
        mimetype: file.mimetype
      },
      options: {
        type: value.type,
        sourceFormat: value.sourceFormat || getSourceFormat(file),
        targetFormat: value.targetFormat,
        startTime: value.startTime,
        duration: value.duration,
        width: value.width,
        fps: value.fps,
        pageSize: value.pageSize
      },
      securityAudit
    });

    return res.status(202).json({
      taskId: String(job.id),
      status: 'queued'
    });
  } catch (error) {
    if (file && file.path) fs.unlink(file.path, () => {});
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
  checkImage,
  auditMedia,
  upload,
  uploadChunk,
  uploadMerge,
  status,
  download
};
