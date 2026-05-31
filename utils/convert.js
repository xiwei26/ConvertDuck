// 将图片绘制到 Canvas 并按目标格式导出临时文件。
function convertImageByCanvas(page, options) {
  const { filePath, format, quality = 0.9, canvasId = "convertCanvas" } = options;

  return new Promise((resolve, reject) => {
    wx.getImageInfo({
      src: filePath,
      success(info) {
        const width = info.width;
        const height = info.height;
        page.setData({ canvasWidth: width, canvasHeight: height });

        const ctx = wx.createCanvasContext(canvasId, page);
        // JPG 不支持透明背景，先铺白底避免透明区域变黑。
        if (format === "jpg") {
          ctx.setFillStyle("#FFFFFF");
          ctx.fillRect(0, 0, width, height);
        }
        ctx.drawImage(filePath, 0, 0, width, height);
        ctx.draw(false, () => {
          wx.canvasToTempFilePath(
            {
              canvasId,
              width,
              height,
              destWidth: width,
              destHeight: height,
              // 小程序 Canvas 暂不直接导出 WEBP，优先选择 png 为原始导出格式
              fileType: format === "jpg" ? "jpg" : "png",
              quality,
              success(res) {
                resolve({
                  tempFilePath: res.tempFilePath,
                  width,
                  height,
                  // 小程序 Canvas 暂不直接导出 WEBP，这里返回 PNG 临时文件并标记目标格式。
                  format
                });
              },
              fail: reject
            },
            page
          );
        });
      },
      fail: reject
    });
  });
}

module.exports = {
  convertImageByCanvas
};
