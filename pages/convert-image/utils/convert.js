const { createWebpPath, removeWebpFile } = require("../../../utils/cache");

const WEBP_UNAVAILABLE = "设备不支持 WebP 导出，请改选 PNG 或 JPG";

function getCanvas(page) {
  return new Promise((resolve, reject) => {
    wx.createSelectorQuery().in(page).select("#convertCanvas").node().exec((res) => {
      const canvas = res && res[0] && res[0].node;
      if (canvas) resolve(canvas);
      else reject(new Error("画布加载失败，请重试"));
    });
  });
}

function loadImage(canvas, filePath) {
  return new Promise((resolve, reject) => {
    const image = canvas.createImage();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("无法读取图片，请重新选择"));
    image.src = filePath;
  });
}

// 部分客户端对不支持的格式会回退到 PNG，必须校验实际字节再交给结果页。
function isWebp(header, size) {
  if (!header || header.byteLength !== 16) return false;
  const tags = String.fromCharCode(...new Uint8Array(header));
  return tags.slice(0, 4) === "RIFF" && tags.slice(8, 12) === "WEBP"
    && ["VP8 ", "VP8L", "VP8X"].includes(tags.slice(12))
    && new DataView(header).getUint32(4, true) + 8 === size;
}

async function exportWebp(canvas, quality) {
  let uri;
  try {
    uri = canvas.toDataURL("image/webp", quality);
  } catch (error) {
    throw new Error(WEBP_UNAVAILABLE);
  }
  const prefix = "data:image/webp;base64,";
  if (typeof uri !== "string" || !uri.startsWith(prefix)) throw new Error(WEBP_UNAVAILABLE);
  const payload = uri.slice(prefix.length);
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  const size = payload.length / 4 * 3 - padding;
  if (size <= 20) throw new Error(WEBP_UNAVAILABLE);

  const fs = wx.getFileSystemManager();
  const filePath = createWebpPath();
  try {
    await new Promise((success, fail) => {
      fs.writeFile({ filePath, data: payload, encoding: "base64", success, fail });
    });
    const { data } = await new Promise((success, fail) => {
      fs.readFile({ filePath, position: 0, length: 16, success, fail });
    });
    if (!isWebp(data, size)) throw new Error(WEBP_UNAVAILABLE);
    return filePath;
  } catch (error) {
    await removeWebpFile(filePath).catch(() => {});
    if (error.message === WEBP_UNAVAILABLE) throw error;
    throw new Error("图片保存失败，请清理缓存后重试");
  }
}

async function convertImageByCanvas(page, { filePath, format, quality = 0.9 }) {
  if (!["png", "jpg", "webp"].includes(format)) throw new Error("请选择支持的输出格式");
  const canvas = await getCanvas(page);
  const image = await loadImage(canvas, filePath);
  const { width, height } = image;
  // WebP 导出时还需生成整张图片的 Base64 字符串，限制单个画布像素缓冲区为 64 MiB。
  if (format === "webp" && (width > 16383 || height > 16383 || width * height > 4096 * 4096)) {
    throw new Error("图片尺寸过大，请缩小后重试");
  }
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (format === "jpg") {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(image, 0, 0, width, height);

    if (format === "webp") {
      const tempFilePath = await exportWebp(canvas, quality);
      return { tempFilePath, width, height, format };
    }

    // wx.canvasToTempFilePath 的 fileType 只支持 png 和 jpg。
    const { tempFilePath } = await new Promise((resolve, reject) => {
      wx.canvasToTempFilePath({
        canvas,
        fileType: format,
        quality,
        destWidth: width,
        destHeight: height,
        success: resolve,
        fail: () => reject(new Error("图片导出失败，请重试"))
      }, page);
    });
    return { tempFilePath, width, height, format };
  } finally {
    canvas.width = 1;
    canvas.height = 1;
  }
}

module.exports = { convertImageByCanvas };
