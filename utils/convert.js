// 使用 Canvas 2D API 将图片绘制到 Canvas 并按目标格式导出临时文件。
function convertImageByCanvas(page, options) {
  const { filePath, format, quality = 0.9 } = options;

  return new Promise((resolve, reject) => {
    // 获取 Canvas 2D 节点
    wx.createSelectorQuery()
      .in(page)
      .select('#convertCanvas')
      .node()
      .exec((res) => {
        if (!res || !res[0]) {
          reject(new Error('Canvas 节点未找到'));
          return;
        }

        const canvas = res[0].node;
        const ctx = canvas.getContext('2d');

        // 创建 Image 对象加载图片
        const img = canvas.createImage();
        img.onload = () => {
          const width = img.width;
          const height = img.height;

          // 【关键】直接设置 Canvas 绘制缓冲区尺寸，确保完整画幅
          canvas.width = width;
          canvas.height = height;

          // JPG 不支持透明背景，先铺白底避免透明区域变黑。
          if (format === 'jpg') {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, width, height);
          }

          // 绘制完整图片
          ctx.drawImage(img, 0, 0, width, height);

          // 导出临时文件
          wx.canvasToTempFilePath(
            {
              canvas,
              fileType: format === 'jpg' ? 'jpg' : 'png',
              quality,
              destWidth: width,
              destHeight: height,
              success(res) {
                resolve({
                  tempFilePath: res.tempFilePath,
                  width,
                  height,
                  format
                });
              },
              fail: reject
            },
            page
          );
        };
        img.onerror = reject;
        img.src = filePath;
      });
  });
}

module.exports = {
  convertImageByCanvas
};
