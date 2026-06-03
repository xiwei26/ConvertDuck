const { convertImageByCanvas } = require("../../utils/convert");
const { BASE_URL } = require("../../utils/request");
const auth = require("../../utils/auth");
const { logUserAction } = require("../../utils/debug");

function parseUploadResponse(res) {
  try {
    return JSON.parse(res.data || "{}");
  } catch (error) {
    return {};
  }
}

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

  chooseImage() {
    logUserAction("convert-image.chooseImage");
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
    const targetFormat = event.currentTarget.dataset.value;
    logUserAction("convert-image.selectFormat", { targetFormat });
    this.setData({ targetFormat });
  },

  onQualityChange(event) {
    this.setData({ quality: event.detail.value });
  },

  ensureLogin() {
    if (auth.getToken()) {
      return Promise.resolve();
    }

    return auth.login();
  },

  checkImageContent() {
    return this.ensureLogin().then(() => new Promise((resolve, reject) => {
      const token = auth.getToken();
      wx.uploadFile({
        url: `${BASE_URL}/api/convert/check-image`,
        filePath: this.data.imagePath,
        name: "file",
        timeout: 60000,
        header: {
          Authorization: token ? `Bearer ${token}` : ""
        },
        success: (res) => {
          const data = parseUploadResponse(res);
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(data);
            return;
          }

          reject(new Error(data.message || "图片安全检测失败，请重新选择图片"));
        },
        fail: reject
      });
    }));
  },

  startConvert() {
    logUserAction("convert-image.startConvert", {
      hasImage: Boolean(this.data.imagePath),
      targetFormat: this.data.targetFormat,
      quality: this.data.quality
    });
    if (!this.data.imagePath) {
      wx.showToast({ title: "请先选择图片", icon: "none" });
      return;
    }

    this.setData({ converting: true });
    this.checkImageContent()
      .then(() => convertImageByCanvas(this, {
        filePath: this.data.imagePath,
        format: this.data.targetFormat,
        quality: this.data.quality / 100
      }))
      .then((result) => {
        wx.navigateTo({
          url: `/pages/result/result?type=image&format=${result.format}&path=${encodeURIComponent(result.tempFilePath)}`
        });
      })
      .catch((error) => {
        wx.showToast({ title: error.message || "转换失败", icon: "none" });
      })
      .finally(() => {
        this.setData({ converting: false });
      });
  }
});
