// 仅管理小程序自己写入用户目录的转换缓存。微信临时文件由系统回收。
const webpName = /^convertduck-image-\d+-[a-z0-9]+\.webp$/;
const activeFiles = new Set();

function createWebpPath() {
  const id = Math.random().toString(36).slice(2) || "0";
  const filePath = `${wx.env.USER_DATA_PATH}/convertduck-image-${Date.now()}-${id}.webp`;
  activeFiles.add(filePath);
  return filePath;
}

function unlink(filePath) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().unlink({
      filePath,
      success: () => resolve(true),
      fail(error) {
        // 文件可能已经被结果页或系统移除。
        if (error.errCode === 1300002 || /no such file or directory/i.test(error.errMsg || "")) {
          resolve(false);
        } else {
          reject(error);
        }
      }
    });
  });
}

function removeWebpFile(filePath) {
  // 结果页接收外部路径参数，只允许回收本次运行中实际创建的文件。
  if (!activeFiles.delete(filePath)) return Promise.resolve(false);
  return unlink(filePath);
}

async function clearAppCache() {
  const dirPath = wx.env.USER_DATA_PATH;
  const names = await new Promise((resolve, reject) => {
    wx.getFileSystemManager().readdir({
      dirPath,
      success: (res) => resolve(res.files),
      fail: reject
    });
  });
  let removed = 0;
  let failed = 0;
  for (const name of names) {
    if (!webpName.test(name)) continue;
    const path = `${dirPath}/${name}`;
    if (activeFiles.has(path)) continue;
    try {
      if (await unlink(path)) removed++;
    } catch (error) {
      failed++;
    }
  }
  return { removed, failed };
}

module.exports = { createWebpPath, removeWebpFile, clearAppCache };
