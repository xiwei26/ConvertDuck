/**
 * PDF 工具原子接口
 *
 * 此文件运行在微信小程序 AI 的独立 JS 环境中，
 * 通过后端 API 完成 PDF 分页提取和多文件合并。
 */

// ============================================================
// 常量
// ============================================================

const PDF_MAX_SIZE = 20 * 1024 * 1024;
const MERGE_MAX_TOTAL_SIZE = 100 * 1024 * 1024;
const MERGE_MAX_FILES = 10;

// ============================================================
// 参数校验
// ============================================================

function formatSize(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

/**
 * 校验页码范围格式
 * 合法格式：数字或数字范围，多个用逗号分隔
 * 例：1-3, 5, 8-10
 */
function isValidPageRange(pages) {
  const text = String(pages || "").trim();
  if (!text) return false;
  const parts = text.split(",");

  return parts.every((part) => {
    const trimmed = part.trim();
    const match = trimmed.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) return false;
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    return start >= 1 && end >= start;
  });
}

// ============================================================
// 导出接口
// ============================================================

/**
 * 原子接口：splitPdf
 * PDF 分页提取
 *
 * @param {Object} params
 * @returns {Object} 结果
 */
function splitPdf(params) {
  const { filePath, fileName, fileSize, pages } = params;

  // 校验文件
  if (!filePath) {
    return { success: false, error: "缺少 PDF 文件路径" };
  }

  if (!fileName || !/\.pdf$/i.test(fileName)) {
    return { success: false, error: "请提供有效的 PDF 文件" };
  }

  if (fileSize > PDF_MAX_SIZE) {
    return {
      success: false,
      error: `文件过大（${formatSize(fileSize)}），最大支持 20MB`
    };
  }

  // 校验页码
  const pagesText = String(pages || "").trim();
  if (!pagesText) {
    return { success: false, error: "请输入页码范围" };
  }

  if (!isValidPageRange(pagesText)) {
    return {
      success: false,
      error: "页码格式不正确，请使用如 '1-3, 5, 8-10' 的格式",
      example: "1-3, 5, 8-10"
    };
  }

  // 流程：上传 → create-job(operation: pdf_split) → 轮询 → 下载
  // 具体 HTTP 交互由小程序 AI 框架网络层实现

  return {
    success: true,
    pages: pagesText,
    fileName,
    advice: `PDF 分页将由后端处理，提取页码范围: ${pagesText}。完整流程：上传文件 → 创建分页任务 → 等待处理 → 下载结果。`
  };
}

/**
 * 原子接口：mergePdf
 * 多 PDF 合并
 *
 * @param {Object} params
 * @returns {Object} 结果
 */
function mergePdf(params) {
  const { files, outputName } = params;

  // 校验文件列表
  if (!Array.isArray(files) || files.length < 2) {
    return {
      success: false,
      error: "请至少提供 2 个 PDF 文件"
    };
  }

  if (files.length > MERGE_MAX_FILES) {
    return {
      success: false,
      error: `最多合并 ${MERGE_MAX_FILES} 个文件`
    };
  }

  // 校验每个文件格式
  const nonPdfIndex = files.findIndex(f => f.fileName && !/\.pdf$/i.test(f.fileName));
  if (nonPdfIndex !== -1) {
    return {
      success: false,
      error: `第 ${nonPdfIndex + 1} 个文件不是 PDF 格式`
    };
  }

  // 校验单个文件大小
  const oversizedIndex = files.findIndex(f => (f.fileSize || 0) > PDF_MAX_SIZE);
  if (oversizedIndex !== -1) {
    return {
      success: false,
      error: files[oversizedIndex].fileName
        ? `文件 "${files[oversizedIndex].fileName}" 超过 20MB 限制`
        : `第 ${oversizedIndex + 1} 个文件超过 20MB 限制`
    };
  }

  // 校验总大小
  const totalSize = files.reduce((sum, f) => sum + Math.max(f.fileSize || 0, 0), 0);
  if (totalSize > MERGE_MAX_TOTAL_SIZE) {
    return {
      success: false,
      error: `文件总大小（${formatSize(totalSize)}）超过 100MB 限制`
    };
  }

  // 流程：依次上传所有文件 → create-job(operation: pdf_merge, inputS3Keys) → 轮询 → 下载
  // 具体 HTTP 交互由小程序 AI 框架网络层实现

  return {
    success: true,
    mergedCount: files.length,
    fileNames: files.map(f => f.fileName),
    totalSize: formatSize(totalSize),
    outputName: outputName || "merged.pdf",
    advice: `将合并 ${files.length} 个 PDF 文件，总大小 ${formatSize(totalSize)}。完整流程：依次上传各文件 → 创建合并任务 → 等待处理 → 下载合并结果。`
  };
}

module.exports = {
  splitPdf,
  mergePdf,
  isValidPageRange
};
