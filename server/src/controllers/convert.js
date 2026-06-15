const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const Joi = require('joi');
const config = require('../config');
const wechat = require('../services/wechat');
const storage = require('../services/storage');
const converter = require('../services/converter');
const {
  getQueueForType,
  buildTaskId,
  findJobByTaskId,
  userHasActiveJob
} = require('../services/convertQueues');
const {
  createAuditMediaToken,
  verifyAuditMediaToken,
  createAuditBatch,
  addAuditBatchItem,
  recordBatchResult,
  cleanupAuditBatch
} = require('../utils/wechatContentSecurity');

// Jobs are split into convert:document and convert:video queues.
const IMAGE_MAX_SIZE = 10 * 1024 * 1024;
const VIDEO_MAX_SIZE = 50 * 1024 * 1024;
const DOC_MAX_SIZE = 20 * 1024 * 1024;
const MULTIPART_PART_SIZE = 5 * 1024 * 1024;
const PRESIGNED_UPLOAD_EXPIRES_SECONDS = 15 * 60;
const PRESIGNED_DOWNLOAD_EXPIRES_SECONDS = 5 * 60;
const PRESIGNED_AUDIT_EXPIRES_SECONDS = 60 * 60;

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

const extToMime = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.webm': 'video/webm'
};

const validDocumentConversions = {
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

const conversionSchema = Joi.object({
  type: Joi.string().valid('video', 'document').required(),
  s3Key: Joi.string().optional(),
  inputS3Keys: Joi.array().items(Joi.string()).min(2).max(10).optional(),
  operation: Joi.string().valid('pdf_split', 'pdf_merge').optional(),
  pages: Joi.string().max(200).optional(),
  fileName: Joi.string().max(255).optional(),
  fileSize: Joi.number().integer().min(1).optional(),
  mimeType: Joi.string().allow('').optional(),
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

const uploadUrlSchema = Joi.object({
  type: Joi.string().valid('video', 'document').required(),
  fileName: Joi.string().max(255).required(),
  fileSize: Joi.number().integer().min(1).required(),
  mimeType: Joi.string().allow('').optional(),
  sourceFormat: Joi.string().allow('').optional()
});

const multipartPartSchema = Joi.object({
  s3Key: Joi.string().required(),
  uploadId: Joi.string().required(),
  partNumber: Joi.number().integer().min(1).max(10000).required()
});

const multipartCompleteSchema = Joi.object({
  s3Key: Joi.string().required(),
  uploadId: Joi.string().required(),
  parts: Joi.array().items(Joi.object({
    partNumber: Joi.number().integer().min(1).max(10000).required(),
    eTag: Joi.string().required()
  })).min(1).required()
});

const Redis = require('ioredis');
const redis = new Redis(config.redisUrl);

const AUDIT_TRACE_PREFIX = 'convertduck:audit:trace:';
const AUDIT_TRACE_TTL = 3600; // 1 小时过期

function removeLocalFile(file) {
  if (file && file.path) {
    fs.unlink(file.path, () => {});
  }
}

async function storeAuditTrace(traceId, userId, s3Key, auditFilename) {
  await redis.set(
    `${AUDIT_TRACE_PREFIX}${traceId}`,
    JSON.stringify({ userId, s3Key, auditFilename }),
    'EX',
    AUDIT_TRACE_TTL
  );
}

async function getAuditTrace(traceId) {
  const raw = await redis.get(`${AUDIT_TRACE_PREFIX}${traceId}`);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function getSourceFormat(file) {
  return path.extname(file.originalname || file.fileName || '').replace('.', '').toLowerCase();
}

function getAuditMediaUrl(file) {
  const token = createAuditMediaToken(file.filename, config.jwtSecret);
  return `${config.publicBaseUrl}/api/convert/audit-media/${encodeURIComponent(file.filename)}?token=${token}`;
}

// 为任意文件路径生成审核访问 URL
function getAuditMediaUrlForFile(filePath) {
  const filename = path.basename(filePath);
  const token = createAuditMediaToken(filename, config.jwtSecret);
  return `${config.publicBaseUrl}/api/convert/audit-media/${encodeURIComponent(filename)}?token=${token}`;
}

// 并发限制器：以指定并发数执行异步任务数组
async function runWithConcurrency(tasks, concurrency = 5) {
  const results = [];
  for (let i = 0; i < tasks.length; i += concurrency) {
    const batch = tasks.slice(i, i + concurrency);
    const settled = await Promise.allSettled(batch.map((fn) => fn()));
    results.push(...settled);
  }
  return results;
}

// 批量提交视频逐帧 + 音频审核
async function submitVideoBatchAudit(file, openid, startTime, duration, userId, plannedS3Key) {
  const batchId = uuidv4();

  // 1. 抽帧（每秒一帧）
  const { frames } = await converter.extractVideoFrames(
    file.path, config.uploadDir, startTime, duration
  );

  // 2. 提取音频
  const audioResult = await converter.extractVideoAudio(
    file.path, config.uploadDir, startTime, duration
  );

  const totalItems = frames.length + (audioResult ? 1 : 0);
  if (totalItems === 0) {
    console.warn('视频未能抽取任何帧或音频，跳过批量审核');
    return null;
  }

  // 3. 收集所有需要保留的本地文件名（供后续清理与 /audit-media 访问）
  const fileNames = [];
  fileNames.push(file.filename); // 原始视频
  frames.forEach((f) => fileNames.push(path.basename(f.path)));
  if (audioResult) fileNames.push(path.basename(audioResult.audioPath));

  // 4. 创建批量审核记录
  await createAuditBatch(batchId, userId, plannedS3Key, fileNames);

  // 5. 构建审核提交任务
  const tasks = [];

  // 0. 打印原始视频审核 URL（供排查）
  const videoUrl = getAuditMediaUrlForFile(file.path);
  console.log(`[审核] 原始视频 url: ${videoUrl}`);

  // 逐帧审核 (media_type: 2 = 图片)
  frames.forEach((frame) => {
    tasks.push(async () => {
      const url = getAuditMediaUrlForFile(frame.path);
      console.log(`[审核] 第 ${frame.second} 秒帧 url: ${url}`);
      try {
        const result = await wechat.submitMediaContentCheck({
          mediaUrl: url,
          mediaType: 2,
          openid,
          scene: 1,
          version: 2
        });
        if (result && result.trace_id) {
          await addAuditBatchItem(batchId, result.trace_id);
          console.log(`[审核] 第 ${frame.second} 秒帧 -> traceId=${result.trace_id}`);
          return { success: true, traceId: result.trace_id, second: frame.second };
        }
        console.warn(`[审核] 第 ${frame.second} 秒帧 返回无 trace_id:`, JSON.stringify(result));
        return { success: false, second: frame.second, error: '无 trace_id' };
      } catch (err) {
        console.error(`[审核] 第 ${frame.second} 秒帧提交失败:`, err.message);
        return { success: false, second: frame.second, error: err.message };
      }
    });
  });

  // 音频审核 (media_type: 1 = 音频)
  if (audioResult) {
    tasks.push(async () => {
      const url = getAuditMediaUrlForFile(audioResult.audioPath);
      console.log(`[审核] 音频 url: ${url}`);
      try {
        const result = await wechat.submitMediaContentCheck({
          mediaUrl: url,
          mediaType: 1,
          openid,
          scene: 1,
          version: 2
        });
        if (result && result.trace_id) {
          await addAuditBatchItem(batchId, result.trace_id);
          console.log(`[审核] 音频 -> traceId=${result.trace_id}`);
          return { success: true, traceId: result.trace_id, type: 'audio' };
        }
        console.warn(`[审核] 音频 返回无 trace_id:`, JSON.stringify(result));
        return { success: false, type: 'audio', error: '无 trace_id' };
      } catch (err) {
        console.error('[审核] 音频提交失败:', err.message);
        return { success: false, type: 'audio', error: err.message };
      }
    });
  }

  // 6. 并发提交（每次最多 5 个请求，避免触发频率限制）
  const results = await runWithConcurrency(tasks, 5);

  const successCount = results.filter((r) => r.status === 'fulfilled' && r.value && r.value.success).length;
  console.log(`批量审核提交完成: ${successCount}/${totalItems} 项成功, frames=${frames.length}, audio=${audioResult ? 1 : 0} (batchId=${batchId})`);

  return { batchId, totalItems, successCount };
}

function auditFileName(file) {
  const filename = path.basename(file && file.filename ? file.filename : '');
  return filename && filename === file.filename ? filename : null;
}

function normalizeExt(fileName, sourceFormat) {
  const fromName = path.extname(fileName || '').toLowerCase();
  if (fromName) return fromName;
  return sourceFormat ? `.${String(sourceFormat).toLowerCase()}` : '';
}

function inferMime(fileName, mimeType, sourceFormat) {
  if (mimeType && mimeType !== 'application/octet-stream') {
    return mimeType;
  }
  return extToMime[normalizeExt(fileName, sourceFormat)] || mimeType || 'application/octet-stream';
}

function buildUploadKey(userId, fileName, sourceFormat) {
  const ext = normalizeExt(fileName, sourceFormat);
  return `uploads/${userId}/${uuidv4()}${ext}`;
}

function userOwnsS3Key(userId, s3Key) {
  return typeof s3Key === 'string' && s3Key.startsWith(`uploads/${userId}/`);
}

function validateFileMetadata(type, fileName, fileSize, mimeType, sourceFormat) {
  const mimetype = inferMime(fileName, mimeType, sourceFormat);
  const size = Number(fileSize || 0);

  let allowedMime;
  let maxSize;
  if (type === 'video') {
    allowedMime = allowedVideoMime;
    maxSize = VIDEO_MAX_SIZE;
  } else if (type === 'document') {
    allowedMime = allowedDocMime;
    maxSize = DOC_MAX_SIZE;
  } else {
    const error = new Error('不支持的转换类型');
    error.status = 400;
    throw error;
  }

  if (!allowedMime.has(mimetype)) {
    const error = new Error('不支持的文件类型');
    error.status = 400;
    throw error;
  }

  if (size < 1) {
    const error = new Error('文件大小无效');
    error.status = 400;
    throw error;
  }

  if (size > maxSize) {
    const sizeLabel = type === 'video' ? '50MB' : '20MB';
    const error = new Error(`文件不能超过${sizeLabel}`);
    error.status = 400;
    throw error;
  }

  return {
    mimetype,
    size
  };
}

function validateConversion(value, file) {
  const originalName = file.originalname || value.fileName || 'file';
  const sourceFormat = value.sourceFormat || getSourceFormat(file);

  validateFileMetadata(
    value.type,
    originalName,
    file.size || value.fileSize,
    file.mimetype || value.mimeType,
    sourceFormat
  );

  if (value.type === 'video' && value.targetFormat !== 'gif') {
    const error = new Error('当前仅支持视频转GIF');
    error.status = 400;
    throw error;
  }

  if (value.type === 'document') {
    if (value.operation === 'pdf_split') {
      if (sourceFormat !== 'pdf' || value.targetFormat !== 'pdf') {
        const error = new Error('PDF 分页仅支持 PDF 文件');
        error.status = 400;
        throw error;
      }
    } else {
      const allowed = validDocumentConversions[sourceFormat];
      if (!allowed || !allowed.includes(value.targetFormat)) {
        const error = new Error(`暂不支持 ${sourceFormat} 转 ${value.targetFormat}`);
        error.status = 400;
        throw error;
      }
    }
  }

  return {
    sourceFormat,
    originalName,
    mimetype: inferMime(originalName, file.mimetype || value.mimeType, sourceFormat),
    size: Number(file.size || value.fileSize)
  };
}

function validatePdfOperation(value) {
  if (value.type !== 'document' || value.sourceFormat !== 'pdf' || value.targetFormat !== 'pdf') {
    const error = new Error('PDF 工具仅支持 PDF 文件');
    error.status = 400;
    throw error;
  }

  if (value.operation === 'pdf_split') {
    if (!value.pages || !String(value.pages).trim()) {
      const error = new Error('请指定要提取的页码');
      error.status = 400;
      throw error;
    }
    if (value.inputS3Keys) {
      const error = new Error('PDF 分页只支持单个文件');
      error.status = 400;
      throw error;
    }
  }

  if (value.operation === 'pdf_merge') {
    if (value.s3Key) {
      const error = new Error('PDF 合并请使用多文件列表');
      error.status = 400;
      throw error;
    }
    if (value.pages) {
      const error = new Error('PDF 合并不需要页码范围');
      error.status = 400;
      throw error;
    }
    if (!value.inputS3Keys || value.inputS3Keys.length < 2) {
      const error = new Error('合并至少需要 2 个文件');
      error.status = 400;
      throw error;
    }
  }
}

function handleStorageError(error, res, next) {
  const code = error.name || error.Code || error.code;
  const statusCode = error.$metadata && error.$metadata.httpStatusCode;

  if (code === 'NoSuchBucket' || statusCode === 404) {
    return res.status(503).json({
      message: `文件存储未初始化，请先创建 MinIO bucket: ${config.s3.bucket}`
    });
  }

  if (code === 'InvalidAccessKeyId' || code === 'SignatureDoesNotMatch' || statusCode === 403) {
    return res.status(503).json({
      message: '文件存储凭据配置错误，请检查 S3_ACCESS_KEY 和 S3_SECRET_KEY'
    });
  }

  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'ETIMEDOUT' || code === 'TimeoutError') {
    return res.status(503).json({
      message: '文件存储服务暂不可用，请检查 S3_ENDPOINT 和 MinIO 状态'
    });
  }

  return next(error);
}

async function upload(req, res, next) {
  try {
    if (!req.file) {
      return res.status(400).json({ message: '请上传文件' });
    }
    // wx.uploadFile 的 formData 字段均为字符串，需转为数值
    if (req.body) {
      ['startTime', 'duration', 'width', 'fps'].forEach((field) => {
        if (typeof req.body[field] === 'string') {
          req.body[field] = Number(req.body[field]);
        }
      });
    }
    return await createConvertJob(req, res, req.file);
  } catch (error) {
    return next(error);
  }
}

async function checkImage(req, res, next) {
  try {
    if (!req.file) {
      return res.status(400).json({ message: '请上传图片' });
    }

    if (!allowedImageMime.has(req.file.mimetype)) {
      removeLocalFile(req.file);
      return res.status(400).json({ message: '不支持的图片类型' });
    }

    if (req.file.size > IMAGE_MAX_SIZE) {
      removeLocalFile(req.file);
      return res.status(400).json({ message: '图片不能超过10MB' });
    }

    await wechat.checkImageContent(req.file.path);
    removeLocalFile(req.file);
    return res.json({ safe: true });
  } catch (error) {
    removeLocalFile(req.file);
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

    const destPath = path.join(chunksDir, `chunk_${chunkIndex}`);
    fs.writeFileSync(destPath, req.file.buffer);

    return res.json({ message: '分片上传成功', chunkIndex: Number(chunkIndex) });
  } catch (error) {
    return next(error);
  }
}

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

    fs.rmSync(chunksDir, { recursive: true, force: true });

    req.file = {
      path: mergedPath,
      originalname: originalName || `file${ext}`,
      mimetype: extToMime[ext] || 'application/octet-stream',
      size: totalSize,
      filename: mergedFilename
    };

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

    return await createConvertJob(req, res, req.file);
  } catch (error) {
    return next(error);
  }
}

async function getUploadUrl(req, res, next) {
  try {
    if (await userHasActiveJob(req.user.id)) {
      return res.status(429).json({ message: '您有正在进行的转换任务，请等待完成后再试' });
    }

    const { value, error } = uploadUrlSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ message: error.message });
    }

    const { mimetype } = validateFileMetadata(
      value.type,
      value.fileName,
      value.fileSize,
      value.mimeType,
      value.sourceFormat
    );

    const s3Key = buildUploadKey(req.user.id, value.fileName, value.sourceFormat);
    const uploadUrl = await storage.getPresignedUploadUrl(
      s3Key,
      PRESIGNED_UPLOAD_EXPIRES_SECONDS,
      mimetype
    );

    return res.json({
      s3Key,
      uploadUrl,
      method: 'PUT',
      headers: {},
      expiresIn: PRESIGNED_UPLOAD_EXPIRES_SECONDS
    });
  } catch (error) {
    return handleStorageError(error, res, next);
  }
}

async function multipartInit(req, res, next) {
  try {
    if (await userHasActiveJob(req.user.id)) {
      return res.status(429).json({ message: '您有正在进行的转换任务，请等待完成后再试' });
    }

    const { value, error } = uploadUrlSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ message: error.message });
    }

    const { mimetype } = validateFileMetadata(
      value.type,
      value.fileName,
      value.fileSize,
      value.mimeType,
      value.sourceFormat
    );

    const s3Key = buildUploadKey(req.user.id, value.fileName, value.sourceFormat);
    const multipart = await storage.createMultipartUpload(s3Key, mimetype);

    return res.json({
      s3Key,
      uploadId: multipart.uploadId,
      partSize: MULTIPART_PART_SIZE,
      expiresIn: PRESIGNED_UPLOAD_EXPIRES_SECONDS
    });
  } catch (error) {
    return handleStorageError(error, res, next);
  }
}

async function multipartPartUrl(req, res, next) {
  try {
    const { value, error } = multipartPartSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ message: error.message });
    }

    if (!userOwnsS3Key(req.user.id, value.s3Key)) {
      return res.status(403).json({ message: '无权访问该文件' });
    }

    const uploadUrl = await storage.getPresignedMultipartPartUrl(
      value.s3Key,
      value.uploadId,
      value.partNumber,
      PRESIGNED_UPLOAD_EXPIRES_SECONDS
    );

    return res.json({
      uploadUrl,
      method: 'PUT',
      headers: {},
      partNumber: value.partNumber,
      expiresIn: PRESIGNED_UPLOAD_EXPIRES_SECONDS
    });
  } catch (error) {
    return handleStorageError(error, res, next);
  }
}

async function multipartComplete(req, res, next) {
  try {
    const { value, error } = multipartCompleteSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ message: error.message });
    }

    if (!userOwnsS3Key(req.user.id, value.s3Key)) {
      return res.status(403).json({ message: '无权访问该文件' });
    }

    await storage.completeMultipartUpload(value.s3Key, value.uploadId, value.parts);
    return res.json({ s3Key: value.s3Key });
  } catch (error) {
    return handleStorageError(error, res, next);
  }
}

async function createJob(req, res, next) {
  try {
    const { value, error } = conversionSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ message: error.message });
    }

    if (value.operation) {
      validatePdfOperation(value);
    }

    // PDF 合并：多文件输入
    if (value.operation === 'pdf_merge') {
      if (!value.inputS3Keys || value.inputS3Keys.length < 2) {
        return res.status(400).json({ message: '合并至少需要 2 个文件' });
      }
      for (const key of value.inputS3Keys) {
        if (!userOwnsS3Key(req.user.id, key)) {
          return res.status(403).json({ message: '无权访问该文件' });
        }
      }
      return await createMergeJob(req, res, value);
    }

    // PDF 分页：单文件 + pages
    if (value.operation === 'pdf_split') {
      if (!value.pages) {
        return res.status(400).json({ message: '请指定要提取的页码' });
      }
      if (!value.s3Key) {
        return res.status(400).json({ message: '请先上传文件' });
      }
    }

    if (!userOwnsS3Key(req.user.id, value.s3Key)) {
      return res.status(403).json({ message: '无权访问该文件' });
    }

    const file = {
      s3Key: value.s3Key,
      originalname: value.fileName || path.basename(value.s3Key),
      mimetype: inferMime(value.fileName, value.mimeType, value.sourceFormat),
      size: value.fileSize
    };

    return await createConvertJob(req, res, file, value);
  } catch (error) {
    return next(error);
  }
}

async function createMergeJob(req, res, value) {
  if (await userHasActiveJob(req.user.id)) {
    return res.status(429).json({ message: '您有正在进行的转换任务，请等待完成后再试' });
  }

  const queue = getQueueForType('document');
  if (!queue) {
    return res.status(400).json({ message: '不支持的转换类型' });
  }

  const job = await queue.add({
    userId: req.user.id,
    file: {
      s3Key: value.inputS3Keys[0],
      originalName: 'merged.pdf',
      size: 0,
      mimetype: 'application/pdf'
    },
    inputS3Keys: value.inputS3Keys,
    options: {
      type: 'document',
      sourceFormat: 'pdf',
      targetFormat: 'pdf',
      operation: 'pdf_merge'
    }
  });

  return res.status(202).json({
    taskId: buildTaskId('document', job.id),
    status: 'queued'
  });
}

async function ensureS3File(req, file, value, metadata, plannedS3Key) {
  if (file.s3Key) {
    return file.s3Key;
  }

  const s3Key = plannedS3Key || buildUploadKey(req.user.id, metadata.originalName, metadata.sourceFormat);
  await storage.uploadLocalFile(s3Key, file.path, metadata.mimetype);
  return s3Key;
}

async function createConvertJob(req, res, file, validatedBody) {
  try {
    if (await userHasActiveJob(req.user.id)) {
      removeLocalFile(file);
      return res.status(429).json({ message: '您有正在进行的转换任务，请等待完成后再试' });
    }

    const validation = validatedBody ? { value: validatedBody, error: null } : conversionSchema.validate(req.body);
    const body = validation.value;
    const validationError = validation.error;
    if (validationError) {
      removeLocalFile(file);
      return res.status(400).json({ message: validationError.message });
    }

    const metadata = validateConversion(body, file);
    const plannedS3Key = file.s3Key || buildUploadKey(req.user.id, metadata.originalName, metadata.sourceFormat);

    // 视频：抽帧 + 提取音频，批量提交微信异步内容审核
    let securityAudit = null;
    if (body.type === 'video' && !file.s3Key) {
      console.log('开始批量提取视频帧和音频用于内容审核...');
      try {
        securityAudit = await submitVideoBatchAudit(
          file,
          req.user.openid,
          body.startTime,
          body.duration,
          req.user.id,
          plannedS3Key
        );
      } catch (auditErr) {
        console.error('批量视频审核提交失败（继续转换）:', auditErr.message);
        // 审核提交失败不阻塞转换流程
      }
    }

    // WeChat 接受提交后先继续转换流程，最终审核结果通过异步回调处理。
    console.log('开始上传到 MinIO...');
    const s3Key = await ensureS3File(req, file, body, metadata, plannedS3Key);
    console.log('MinIO 上传完成 s3Key=', s3Key);

    const queue = getQueueForType(body.type);
    if (!queue) {
      removeLocalFile(file);
      return res.status(400).json({ message: '不支持的转换类型' });
    }

    const job = await queue.add({
      userId: req.user.id,
      file: {
        s3Key,
        originalName: metadata.originalName,
        size: metadata.size,
        mimetype: metadata.mimetype
      },
      options: {
        type: body.type,
        sourceFormat: metadata.sourceFormat,
        targetFormat: body.targetFormat,
        startTime: body.startTime,
        duration: body.duration,
        width: body.width,
        fps: body.fps,
        pageSize: body.pageSize,
        operation: body.operation,
        pages: body.pages
      },
      securityAudit
    });

    // 视频审核相关本地文件（原始视频、抽帧、音频）等待微信回调后由定时清理任务删除
    const shouldRemoveUploadedFile = !(body.type === 'video' && securityAudit && securityAudit.batchId && file.filename);
    if (shouldRemoveUploadedFile) {
      removeLocalFile(file);
    }
    return res.status(202).json({
      taskId: buildTaskId(body.type, job.id),
      status: 'queued'
    });
  } catch (error) {
    removeLocalFile(file);
    console.error('createConvertJob 失败:', error.message, error.stack);
    return error.status ? res.status(error.status).json({ message: error.message }) : Promise.reject(error);
  }
}

async function status(req, res, next) {
  try {
    const found = await findJobByTaskId(req.params.taskId);
    if (!found || found.job.data.userId !== req.user.id) {
      return res.status(404).json({ message: '任务不存在' });
    }

    const state = await found.job.getState();
    const result = found.job.returnvalue ? { ...found.job.returnvalue } : null;
    if (state === 'completed' && result && result.s3Key) {
      result.downloadUrl = await storage.getPresignedDownloadUrl(
        result.s3Key,
        PRESIGNED_DOWNLOAD_EXPIRES_SECONDS,
        result.fileName
      );
    }

    return res.json({
      taskId: buildTaskId(found.type, found.job.id),
      status: state,
      progress: found.job.progress(),
      failedReason: found.job.failedReason || null,
      result
    });
  } catch (error) {
    return next(error);
  }
}

async function download(req, res, next) {
  try {
    const found = await findJobByTaskId(req.params.taskId);
    if (!found || found.job.data.userId !== req.user.id) {
      return res.status(404).json({ message: '任务不存在' });
    }

    const state = await found.job.getState();
    const result = found.job.returnvalue;
    if (state !== 'completed' || !result) {
      return res.status(400).json({ message: '任务尚未完成' });
    }

    if (result.s3Key) {
      const downloadUrl = await storage.getPresignedDownloadUrl(
        result.s3Key,
        PRESIGNED_DOWNLOAD_EXPIRES_SECONDS,
        result.fileName
      );
      if (req.query.redirect === '0') {
        return res.json({
          downloadUrl,
          fileName: result.fileName
        });
      }
      return res.redirect(302, downloadUrl);
    }

    if (result.outputPath && fs.existsSync(result.outputPath)) {
      return res.download(result.outputPath, result.fileName || path.basename(result.outputPath));
    }

    return res.status(404).json({ message: '文件已过期' });
  } catch (error) {
    return next(error);
  }
}

async function auditCallback(req, res, next) {
  try {
    const { signature, timestamp, nonce, openid } = req.query;
    const xmlBody = req.body || '';

    // 1. 验证微信签名
    if (!signature || !timestamp || !nonce) {
      return res.status(403).send('Forbidden');
    }

    const callbackToken = config.wx.callbackToken;
    if (callbackToken) {
      const crypto = require('crypto');
      const sorted = [callbackToken, timestamp, nonce].sort().join('');
      const expected = crypto.createHash('sha1').update(sorted).digest('hex');
      if (signature !== expected) {
        console.warn('微信回调签名验证失败');
        return res.status(403).send('Forbidden');
      }
    }

    // 2. 解析 XML 提取 trace_id 和审核结果
    console.log('微信回调 XML body:', xmlBody);

    function xmlValue(xml, tag) {
      const regex = new RegExp(`<${tag}><!\\[CDATA\\[([^\\]]*)\\]\\]></${tag}>|<${tag}>([^<]*)</${tag}>`, 'i');
      const match = xml.match(regex);
      if (match) return match[1] !== undefined ? match[1] : match[2];
      return null;
    }

    // 从整个 XML 提取 trace_id
    const traceId = xmlValue(xmlBody, 'trace_id');

    // 提取 suggest：可能在 <result><suggest> 或单独 <suggest>
    let suggest = null;
    const resultSection = xmlBody.match(/<result>([\s\S]*?)<\/result>/i);
    if (resultSection) {
      suggest = xmlValue(resultSection[1], 'suggest');
    }
    // 回退：从整个 XML 中找 suggest
    if (!suggest) {
      suggest = xmlValue(xmlBody, 'suggest');
    }

    console.log(`微信媒体审核回调 traceId=${traceId} suggest=${suggest} openid=${openid}`);

    if (!traceId) {
      // 可能只是 URL 验证请求（GET），这里返回空响应即可
      // POST 但没有 trace_id，可能是其他类型的事件通知，直接返回成功
      return res.send('success');
    }

    // 3. 先尝试批量审核结果匹配（新的逐帧+音频批量审核）
    const batchResult = await recordBatchResult(traceId, suggest);
    if (batchResult) {
      if (batchResult.allDone) {
        console.log(`批量审核全部完成 batchId=${batchResult.batchId} userId=${batchResult.userId} ` +
          `s3Key=${batchResult.s3Key} isRisky=${batchResult.isRisky}`);

        if (batchResult.isRisky) {
          console.warn(`批量审核不通过，删除 S3 文件 s3Key=${batchResult.s3Key}`);
          try {
            await storage.deleteFile(batchResult.s3Key);
          } catch (err) {
            console.error(`删除审核不通过文件失败: ${err.message}`);
          }
        }

        // 批量审核完成，清理 batch 记录
        await cleanupAuditBatch(batchResult.batchId);
      }
      // 无论是否 allDone，找到 batch 匹配就返回 success
      return res.send('success');
    }

    // 4. 回退：旧版单 trace 审核（兼容）
    const trace = await getAuditTrace(traceId);
    if (trace) {
      const isRisky = suggest === 'risky' || suggest === 'review';
      if (isRisky) {
        console.warn(`（旧版）视频内容审核不通过 traceId=${traceId} userId=${trace.userId} s3Key=${trace.s3Key}`);
        try {
          await storage.deleteFile(trace.s3Key);
        } catch (err) {
          console.error(`删除审核不通过文件失败: ${err.message}`);
        }
      }
      await redis.del(`${AUDIT_TRACE_PREFIX}${traceId}`);
    }

    return res.send('success');
  } catch (error) {
    console.error('审核回调处理失败:', error);
    // 始终返回 success 避免微信重复推送
    return res.send('success');
  }
}

module.exports = {
  checkImage,
  auditMedia,
  auditCallback,
  upload,
  uploadChunk,
  uploadMerge,
  getUploadUrl,
  createJob,
  multipartInit,
  multipartPartUrl,
  multipartComplete,
  status,
  download
};
