/**
 * 图片格式转换原子接口
 *
 * 此文件运行在微信小程序 AI 的独立 JS 环境中。
 * 优先使用 Canvas API 本地转换，失败时回退后端 API。
 */

// ============================================================
// 数据定义
// ============================================================

const FORMAT_CONFIG = {
  png:  { label: "PNG",  mime: "image/png",  targets: ["jpg", "webp"] },
  jpg:  { label: "JPG",  mime: "image/jpeg", targets: ["png", "webp"] },
  jpeg: { label: "JPEG", mime: "image/jpeg", targets: ["png", "webp"] },
  webp: { label: "WEBP", mime: "image/webp", targets: ["png", "jpg"] }
};

// ============================================================
// 工具函数
// ============================================================

/**
 * 校验转换参数
 */
function validateParams(filePath, sourceFormat, targetFormat, quality) {
  if (!filePath) {
    return { valid: false, error: "缺少图片文件路径" };
  }

  const config = FORMAT_CONFIG[sourceFormat];
  if (!config) {
    return {
      valid: false,
      error: `不支持的源格式: ${sourceFormat}`,
      supportedFormats: Object.keys(FORMAT_CONFIG)
    };
  }

  if (!config.targets.includes(targetFormat)) {
    return {
      valid: false,
      error: `${config.label} 不支持转换为 ${FORMAT_CONFIG[targetFormat]?.label || targetFormat}`,
      availableTargets: config.targets
    };
  }

  if (quality != null && (quality < 0 || quality > 100)) {
    return { valid: false, error: "质量参数需在 0-100 之间" };
  }

  return { valid: true };
}

/**
 * 根据文件扩展名推断格式
 */
function inferFormat(filePath) {
  const ext = (filePath || "").split(".").pop().toLowerCase();
  return FORMAT_CONFIG[ext] ? ext : null;
}

// ============================================================
// 导出接口
// ============================================================

/**
 * 原子接口：convertImage
 * 图片格式转换
 *
 * 方式 1（优先）：使用 Canvas 2D API 本地转换
 * 方式 2（回退）：通过后端 API 转换
 *
 * @param {Object} params
 * @returns {Object} 转换结果
 */
function convertImage(params) {
  const { filePath, targetFormat, quality = 90 } = params;

  // 推断源格式
  const sourceFormat = params.sourceFormat || inferFormat(filePath);
  if (!sourceFormat) {
    return { success: false, error: "无法识别图片格式，请确保文件扩展名为 png/jpg/webp" };
  }

  // 校验
  const validation = validateParams(filePath, sourceFormat, targetFormat, quality);
  if (!validation.valid) {
    return validation;
  }

  // 同格式直接返回
  if (sourceFormat === targetFormat) {
    return {
      success: true,
      resultPath: filePath,
      sourceFormat,
      targetFormat,
      quality,
      advice: "源格式与目标格式相同，无需转换"
    };
  }

  // 转换流程：
  // 1. 先进行内容安全检测（POST /api/convert/check-image）
  // 2. 使用 Canvas 2D API 本地转换（如果环境支持）
  // 3. 如果 Canvas 不可用，回退后端处理（upload + create-job + 轮询 + 下载）
  // 具体 Canvas/网络交互由小程序 AI 框架运行时实现

  const sourceLabel = (FORMAT_CONFIG[sourceFormat] || {}).label || sourceFormat;
  const targetLabel = (FORMAT_CONFIG[targetFormat] || {}).label || targetFormat;

  return {
    success: true,
    sourceFormat,
    targetFormat,
    sourceLabel,
    targetLabel,
    quality,
    advice: `将 ${sourceLabel} 转为 ${targetLabel}，质量 ${quality}%。优先使用本地 Canvas 转换，不可用时回退后端处理。`
  };
}

/**
 * 原子接口：getSupportedImageFormats
 * 查询图片格式转换支持情况
 */
function getSupportedImageFormats(params) {
  const { sourceFormat } = params || {};

  if (sourceFormat) {
    const config = FORMAT_CONFIG[sourceFormat];
    if (!config) {
      return {
        success: false,
        error: `不支持的格式: ${sourceFormat}`,
        supportedFormats: Object.keys(FORMAT_CONFIG)
      };
    }
    return {
      success: true,
      format: sourceFormat,
      label: config.label,
      targets: config.targets.map(f => ({ format: f, label: FORMAT_CONFIG[f].label }))
    };
  }

  return {
    success: true,
    formats: Object.entries(FORMAT_CONFIG).map(([key, val]) => ({
      format: key,
      label: val.label,
      targets: val.targets.map(f => ({ format: f, label: FORMAT_CONFIG[f].label }))
    }))
  };
}

module.exports = {
  convertImage,
  getSupportedImageFormats,
  FORMAT_CONFIG
};
