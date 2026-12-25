const fs = require('fs/promises');
const path = require('path');
const config = require('../config');

const ONE_DAY = 24 * 60 * 60 * 1000;

async function cleanupDir(dir) {
  const cutoff = Date.now() - ONE_DAY;
  try {
    const entries = await fs.opendir(dir);
    for await (const entry of entries) {
      if (!entry.isFile()) continue;
      const filePath = path.join(dir, entry.name);
      try {
        const stat = await fs.lstat(filePath);
        if (stat.isFile() && stat.mtimeMs < cutoff) await fs.unlink(filePath);
      } catch (error) {
        // 同机 Worker 可能已在目录扫描后删除了临时文件。
        if (error.code !== 'ENOENT') console.warn('临时文件清理失败', error.code);
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('临时目录读取失败', error.code);
  }
}

// 清理超过 1 天的上传文件和转换输出文件。
function cleanupTempFiles() {
  return Promise.all([cleanupDir(config.uploadDir), cleanupDir(config.outputDir)]);
}

module.exports = {
  ONE_DAY,
  cleanupTempFiles
};
