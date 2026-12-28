const fs = require('fs/promises');
const path = require('path');
const config = require('../config');

const ONE_DAY = 24 * 60 * 60 * 1000;

async function cleanupDir(dir) {
  const cutoff = Date.now() - ONE_DAY;
  try {
    const entries = await fs.opendir(dir);
    for await (const entry of entries) {
      // Worker 异常退出时可能来不及执行 PDF 导出的 finally 清理。
      const pdfWorkspace = dir === config.outputDir && entry.isDirectory()
        && /^convertduck-pdf-[A-Za-z0-9]{6}$/.test(entry.name);
      if (!entry.isFile() && !pdfWorkspace) continue;
      const filePath = path.join(dir, entry.name);
      try {
        const stat = await fs.lstat(filePath);
        if (stat.mtimeMs >= cutoff) continue;
        if (stat.isFile()) await fs.unlink(filePath);
        else if (pdfWorkspace && stat.isDirectory()) await fs.rm(filePath, { recursive: true, force: true });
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
