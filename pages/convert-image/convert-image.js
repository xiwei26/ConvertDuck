const { convertImageByCanvas } = require("../../utils/convert");

Page({
  data: {
    imagePath: "",
    targetFormat: "png",
    quality: 90,
    converting: false,
    canvasWidth: 300,
    canvasHeight: 300,
    formats: [
      { label: "PNG", value: "png" },
      { label: "JPG", value: "jpg" },
      { label: "WEBP", value: "webp" }
    ]
  },

  chooseImage() {
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      success: (res) => {
        const file = res.tempFiles[0];
        this.setData({ imagePath: file.tempFilePath });
      }
    });
  },

  selectFormat(event) {
    this.setData({ targetFormat: event.currentTarget.dataset.value });
  },

  onQualityChange(event) {
    this.setData({ quality: event.detail.value });
  },

  startConvert() {
    if (!this.data.imagePath) {
      wx.showToast({ title: "请先选择图片", icon: "none" });
      return;
    }

    this.setData({ converting: true });
    convertImageByCanvas(this, {
      filePath: this.data.imagePath,
      format: this.data.targetFormat,
      quality: this.data.quality / 100
    })
      .then((result) => {
        wx.navigateTo({
          url: `/pages/result/result?type=image&format=${result.format}&path=${encodeURIComponent(result.tempFilePath)}`
        });
      })
      .catch(() => {
        wx.showToast({ title: "转换失败", icon: "none" });
      })
      .finally(() => {
        this.setData({ converting: false });
      });
  }
});
