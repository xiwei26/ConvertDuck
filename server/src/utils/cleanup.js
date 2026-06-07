const fs = require('fs');
const path = require('path');
const config = require('../config');

const ONE_DAY = 24 * 60 * 60 * 1000;

function cleanupDir(dir) {
  if (!fs.existsSync(dir)) {
    return;
  }

  const now = Date.now();
  for (const file of fs.readdirSync(dir)) {
    const filePath = path.join(dir, file);
    const stat = fs.statSync(filePath);

    if (stat.isFile() && now - stat.mtimeMs > ONE_DAY) {
      fs.unlink(filePath, () => {});
    }
  }
}

// 清理超过 1 天的上传文件和转换输出文件。
function cleanupTempFiles() {
  cleanupDir(config.uploadDir);
  cleanupDir(config.outputDir);
}

module.exports = {
  ONE_DAY,
  cleanupTempFiles
};
