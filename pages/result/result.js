Page({
  data: {
    type: "image",
    format: "",
    filePath: "",
    fileUrl: "",
    saving: false,
    isImageLike: true,
    formatText: ""
  },

  onLoad(options) {
    const type = options.type || "image";
    const format = options.format || "";
    const filePath = options.path ? decodeURIComponent(options.path) : "";
    const fileUrl = options.url ? decodeURIComponent(options.url) : "";
    const isImageLike = type === "image" || format === "gif";

    this.setData({
      type,
      format,
      filePath,
      fileUrl,
      isImageLike,
      formatText: (format || type).toUpperCase()
    });
  },

  saveFile() {
    const source = this.data.filePath || this.data.fileUrl;
    if (!source) {
      wx.showToast({ title: "暂无可保存文件", icon: "none" });
      return;
    }

    this.setData({ saving: true });
    if (source.indexOf("http") === 0) {
      wx.downloadFile({
        url: source,
        success: (res) => this.saveLocalFile(res.tempFilePath),
        fail: () => wx.showToast({ title: "下载失败", icon: "none" }),
        complete: () => this.setData({ saving: false })
      });
      return;
    }

    this.saveLocalFile(source).finally(() => {
      this.setData({ saving: false });
    });
  },

  saveLocalFile(path) {
    // 图片走相册保存，视频走视频相册保存，其余文件走打开分享。
    if (this.data.isImageLike) {
      return new Promise((resolve) => {
        wx.saveImageToPhotosAlbum({
          filePath: path,
          success: () => {
            wx.showToast({ title: "已保存到相册", icon: "success" });
            resolve();
          },
          fail: () => {
            wx.showToast({ title: "保存失败，请检查权限", icon: "none" });
            resolve();
          }
        });
      });
    }

    return new Promise((resolve) => {
      wx.saveVideoToPhotosAlbum({
        filePath: path,
        success: () => {
          wx.showToast({ title: "已保存到相册", icon: "success" });
          resolve();
        },
        fail: () => {
          wx.showToast({ title: "保存失败，请检查权限", icon: "none" });
          resolve();
        }
      });
    });
  }
});
