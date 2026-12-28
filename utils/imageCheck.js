const { uploadWithLogin } = require("./auth");

const IMAGE_MAX_SIZE = 10 * 1024 * 1024;

// 图片格式转换和图片转 PDF 使用相同的审核结果判定。
async function checkImageContent(filePath) {
  const result = await uploadWithLogin({ url: "/api/convert/check-image", filePath });
  if (!result || result.safe !== true) {
    throw new Error("图片安全检测失败，请重新选择图片");
  }
}

module.exports = { checkImageContent, IMAGE_MAX_SIZE };
