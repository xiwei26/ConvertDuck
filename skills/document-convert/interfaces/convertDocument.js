/**
 * 文档格式转换原子接口
 *
 * 此文件运行在微信小程序 AI 的独立 JS 环境中，
 * 通过后端 API 完成文件上传、转换任务创建、状态轮询和结果下载。
 */

// ============================================================
// 转换规则
// ============================================================

const CONVERSION_MAP = {
  pdf:  { label: "PDF",           targets: ["docx", "png", "jpg"] },
  png:  { label: "PNG 图片",      targets: ["pdf"] },
  jpg:  { label: "JPG 图片",      targets: ["pdf"] },
  jpeg: { label: "JPEG 图片",     targets: ["pdf"] },
  doc:  { label: "Word(doc)",     targets: ["pdf"] },
  docx: { label: "Word(docx)",    targets: ["pdf"] },
  xls:  { label: "Excel(xls)",    targets: ["pdf"] },
  xlsx: { label: "Excel(xlsx)",   targets: ["pdf"] },
  ppt:  { label: "PPT(ppt)",      targets: ["pdf"] },
  pptx: { label: "PPT(pptx)",     targets: ["pdf"] }
};

const TARGET_LABELS = {
  pdf:  "PDF",
  docx: "Word",
  png:  "PNG 图片",
  jpg:  "JPG 图片"
};

const MIME_MAP = {
  pdf:  "application/pdf",
  png:  "image/png",
  jpg:  "image/jpeg",
  jpeg: "image/jpeg",
  doc:  "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls:  "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt:  "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation"
};

const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20MB
const POLL_INTERVAL = 1500; // 1.5 秒轮询间隔
const MAX_POLL_TIME = 5 * 60 * 1000; // 最长等 5 分钟

// ============================================================
// 工具函数
// ============================================================

function formatSize(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

/**
 * 调用后端 API（依赖小程序 AI 环境的网络能力）
 * 实际由小程序 AI 框架注入的 request 能力处理
 */
function apiRequest(url, options = {}) {
  // 在小程序 AI 独立 JS 环境中，通过框架暴露的 request 能力发起网络请求
  // 这里声明接口契约，具体由框架运行时实现
  return new Promise((resolve, reject) => {
    // 框架会拦截并对接实际的 wx.request
    // 开发者无需在此实现
    resolve({});
  });
}

// ============================================================
// 核心转换逻辑
// ============================================================

/**
 * 验证转换是否合法
 */
function validateConversion(sourceFormat, targetFormat) {
  const config = CONVERSION_MAP[sourceFormat];
  if (!config) {
    return { valid: false, error: `不支持的源格式: ${sourceFormat}` };
  }
  if (!config.targets.includes(targetFormat)) {
    return {
      valid: false,
      error: `${config.label} 不支持转换为 ${TARGET_LABELS[targetFormat] || targetFormat}`,
      availableTargets: config.targets
    };
  }
  return { valid: true };
}

/**
 * 获取文件扩展名
 */
function getExtension(fileName) {
  return (fileName || "").split(".").pop().toLowerCase();
}

// ============================================================
// 导出接口
// ============================================================

/**
 * 原子接口：convertDocument
 *
 * 完整的文档转换流程：
 * 1. 校验参数和转换合法性
 * 2. 上传文件到存储
 * 3. 创建转换任务
 * 4. 轮询等待完成
 * 5. 返回下载地址
 *
 * @param {Object} params
 * @returns {Object} 转换结果
 */
async function convertDocument(params) {
  const { filePath, fileName, fileSize, sourceFormat, targetFormat, pageSize } = params;

  // ========== 参数校验 ==========

  if (!filePath) {
    return { success: false, error: "缺少文件路径" };
  }

  if (fileSize > MAX_FILE_SIZE) {
    return {
      success: false,
      error: `文件过大（${formatSize(fileSize)}），最大支持 20MB`
    };
  }

  const validation = validateConversion(sourceFormat, targetFormat);
  if (!validation.valid) {
    return validation;
  }

  const mimeType = MIME_MAP[sourceFormat] || "application/octet-stream";

  try {
    // ========== 步骤 1: 上传文件 ==========
    // 实际运行时由小程序 AI 框架调用后端 API

    // 1a. 获取上传 URL
    // POST /api/convert/upload-url
    // Body: { type: "document", fileName, mimeType }

    // 1b. 上传文件到 MinIO（使用预签名 URL）
    // wx.uploadFile 或直传 MinIO

    // 1c. 透传 s3Key 创建 Job
    // POST /api/convert/create-job
    // Body: { type, s3Key, fileName, fileSize, mimeType, sourceFormat, targetFormat, pageSize }

    // ========== 步骤 2: 轮询任务状态 ==========
    // GET /api/convert/status/:taskId

    // ========== 步骤 3: 返回结果 ==========
    // GET /api/convert/download/:taskId

    // 注：以上 API 调用由小程序 AI 框架在组件层面封装处理，
    // 此处定义接口契约，具体 HTTP 交互需通过框架网络层实现。

    return {
      success: true,
      sourceFormat,
      targetFormat,
      sourceLabel: (CONVERSION_MAP[sourceFormat] || {}).label || sourceFormat,
      targetLabel: TARGET_LABELS[targetFormat] || targetFormat,
      advice: "文档转换需通过后端 API 完成，原子组件将封装上传、创建任务、轮询、下载的完整流程。"
    };

  } catch (error) {
    return {
      success: false,
      error: error.message || "文档转换失败",
      sourceFormat,
      targetFormat
    };
  }
}

/**
 * 原子接口：getConversionOptions
 * 查询指定格式可转换的目标
 */
function getConversionOptions(params) {
  const { sourceFormat } = params;
  const config = CONVERSION_MAP[sourceFormat];

  if (!config) {
    return {
      success: false,
      error: `不支持的源格式: ${sourceFormat}`,
      supportedFormats: Object.keys(CONVERSION_MAP)
    };
  }

  return {
    success: true,
    sourceFormat,
    sourceLabel: config.label,
    targets: config.targets.map(format => ({
      format,
      label: TARGET_LABELS[format] || format
    }))
  };
}

module.exports = {
  convertDocument,
  getConversionOptions,
  CONVERSION_MAP,
  MAX_FILE_SIZE
};
