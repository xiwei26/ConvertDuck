const fs = require('fs');
const path = require('path');
const config = require('../config');

const ONE_HOUR = 60 * 60 * 1000;
const ONE_DAY = 24 * 60 * 60 * 1000;

function cleanupDir(dir, maxAge = ONE_DAY) {
  if (!fs.existsSync(dir)) {
    return;
  }

  const now = Date.now();
  for (const file of fs.readdirSync(dir)) {
    const filePath = path.join(dir, file);
    try {
      const stat = fs.statSync(filePath);
      if (stat.isFile() && now - stat.mtimeMs > maxAge) {
        fs.unlink(filePath, () => {});
      }
    } catch (e) {
      // 文件已不存在，忽略
    }
  }
}

// 清理超过 1 天的上传文件和转换输出文件。
function cleanupTempFiles() {
  cleanupDir(config.uploadDir, ONE_DAY);
  cleanupDir(config.outputDir, ONE_DAY);
}

// 清理超过 1 小时的审核临时文件（抽帧图片、音频）
function cleanupAuditFiles() {
  if (!fs.existsSync(config.uploadDir)) return;

  const now = Date.now();
  const auditPatterns = ['_frame_', '_audio.'];

  for (const file of fs.readdirSync(config.uploadDir)) {
    const isAuditFile = auditPatterns.some((p) => file.includes(p));
    if (!isAuditFile) continue;

    const filePath = path.join(config.uploadDir, file);
    try {
      const stat = fs.statSync(filePath);
      if (stat.isFile() && now - stat.mtimeMs > ONE_HOUR) {
        fs.unlink(filePath, () => {});
        console.log(`[清理] 审核临时文件已删除: ${file}`);
      }
    } catch (e) {
      // 文件已不存在，忽略
    }
  }
}

module.exports = {
  ONE_DAY,
  cleanupTempFiles,
  cleanupAuditFiles
};
