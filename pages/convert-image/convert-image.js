const { convertImageByCanvas } = require("./utils/convert");
const { checkImageContent, IMAGE_MAX_SIZE } = require("../../utils/imageCheck");
const { removeWebpFile } = require("../../utils/cache");
const { logUserAction } = require("../../utils/debug");

Page({
  data: {
    imagePath: "",
    targetFormat: "png",
    quality: 90,
    converting: false,
    formats: [
      { label: "PNG", value: "png" },
      { label: "JPG", value: "jpg" },
      { label: "WEBP", value: "webp" }
    ]
  },

  onUnload() {
    this._unloaded = true;
  },

  chooseImage() {
    if (this.data.converting) return;
    logUserAction("convert-image.chooseImage");
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      success: (res) => {
        if (this._unloaded || this.data.converting) return;
        const file = res.tempFiles[0];
        if (file.size > IMAGE_MAX_SIZE) {
          wx.showToast({ title: "请选择不超过 10MB 的图片", icon: "none" });
          return;
        }
        this.setData({ imagePath: file.tempFilePath });
      }
    });
  },

  selectFormat(event) {
    if (this.data.converting) return;
    const targetFormat = event.currentTarget.dataset.value;
    logUserAction("convert-image.selectFormat", { targetFormat });
    this.setData({ targetFormat });
  },

  onQualityChange(event) {
    if (this.data.converting) return;
    this.setData({ quality: event.detail.value });
  },

  async startConvert() {
    if (this.data.converting) return;
    logUserAction("convert-image.startConvert", {
      hasImage: Boolean(this.data.imagePath),
      targetFormat: this.data.targetFormat,
      quality: this.data.quality
    });
    if (!this.data.imagePath) {
      wx.showToast({ title: "请先选择图片", icon: "none" });
      return;
    }

    const { imagePath, targetFormat, quality } = this.data;
    this.setData({ converting: true });
    let pendingWebp = "";
    try {
      await checkImageContent(imagePath);
      if (this._unloaded) return;
      const result = await convertImageByCanvas(this, {
        filePath: imagePath,
        format: targetFormat,
        quality: quality / 100
      });
      if (result.format === "webp") pendingWebp = result.tempFilePath;
      if (this._unloaded) return;
      await new Promise((resolve, reject) => {
        wx.navigateTo({
          url: `/pages/result/result?type=image&format=${result.format}&path=${encodeURIComponent(result.tempFilePath)}`,
          success: resolve,
          fail: () => reject(new Error("无法打开结果页，请重试"))
        });
      });
      // 导航成功后由结果页在卸载时清理 WebP 文件。
      pendingWebp = "";
    } catch (error) {
      if (!this._unloaded) wx.showToast({ title: error.message || "转换失败，请重试", icon: "none" });
    } finally {
      if (pendingWebp) removeWebpFile(pendingWebp).catch(() => {});
      if (!this._unloaded) this.setData({ converting: false });
    }
  }
});
