const { buildAuthenticatedDownloadOptions } = require("../../utils/download");
const { logUserAction } = require("../../utils/debug");

const IMAGE_FORMATS = ["png", "jpg", "jpeg", "gif", "webp"];

Page({
  data: {
    type: "image",
    format: "",
    filePath: "",
    fileUrl: "",
    saving: false,
    isImageLike: true,
    isDocument: false,
    formatText: ""
  },

  onLoad(options) {
    const type = options.type || "image";
    const format = (options.format || "").toLowerCase();
    const filePath = options.path ? decodeURIComponent(options.path) : "";
    const fileUrl = options.url ? decodeURIComponent(options.url) : "";
    const isImageLike = type === "image" || IMAGE_FORMATS.includes(format);
    const isDocument = type === "document" && !isImageLike;

    this.setData({
      type,
      format,
      filePath,
      fileUrl,
      isImageLike,
      isDocument,
      formatText: (format || type).toUpperCase()
    });
  },

  saveFile() {
    const source = this.data.filePath || this.data.fileUrl;
    logUserAction("result.saveFile", {
      type: this.data.type,
      format: this.data.format,
      isDocument: this.data.isDocument,
      isImageLike: this.data.isImageLike,
      hasSource: Boolean(source)
    });
    if (!source) {
      wx.showToast({ title: "暂无可保存文件", icon: "none" });
      return;
    }

    // 文档类型直接下载保存到本地文件
    if (this.data.isDocument) {
      this.saveDocumentFile(source);
      return;
    }

    // 先确保有相册写入权限，再执行保存
    this.ensureWritePermission()
      .then(() => {
      this.setData({ saving: true });
      if (source.indexOf("http") === 0) {
        const token = wx.getStorageSync("token");
        const downloadOptions = buildAuthenticatedDownloadOptions({ url: source, token });
        downloadOptions.success = (res) => {
          if (res.statusCode === 200) {
            this.saveLocalFile(res.tempFilePath).finally(() => {
              this.setData({ saving: false });
            });
          } else if (res.statusCode === 401) {
            wx.showToast({ title: "登录已过期，请重新登录", icon: "none" });
            this.setData({ saving: false });
          } else {
            wx.showToast({ title: "下载失败", icon: "none" });
            this.setData({ saving: false });
          }
        };
        downloadOptions.fail = (err) => {
          const errMsg = err.errMsg || "";
          if (errMsg.indexOf("url not in domain list") > -1) {
            wx.showToast({ title: "下载地址未配置合法域名", icon: "none" });
          } else if (errMsg.indexOf("timeout") > -1) {
            wx.showToast({ title: "下载超时", icon: "none" });
          } else {
            wx.showToast({ title: "下载失败", icon: "none" });
          }
          this.setData({ saving: false });
        };
        wx.downloadFile({
          url: downloadOptions.url,
          timeout: downloadOptions.timeout,
          header: downloadOptions.header,
          success: downloadOptions.success,
          fail: downloadOptions.fail
        });
        return;
      }

        this.saveLocalFile(source).finally(() => {
          this.setData({ saving: false });
        });
      })
      .catch(() => {
        // 权限被拒绝，已在 ensureWritePermission 中处理 UI 提示
      });
  },

  // 文档文件保存：下载后通过 wx.saveFileToDisk 或打开文档
  saveDocumentFile(source) {
    this.setData({ saving: true });

    const doSave = (tempFilePath) => {
      // 尝试使用 saveFileToDisk（基础库 2.11.0+）
      if (wx.saveFileToDisk) {
        wx.saveFileToDisk({
          filePath: tempFilePath,
          success: () => {
            wx.showToast({ title: "已保存到本地", icon: "success" });
          },
          fail: (err) => {
            // saveFileToDisk 失败，降级为打开文档预览
            this.openDocument(tempFilePath);
          },
          complete: () => {
            this.setData({ saving: false });
          }
        });
        return;
      }

      // 降级方案：直接用 openDocument 打开，用户可在预览中转发/保存
      this.openDocument(tempFilePath);
      this.setData({ saving: false });
    };

    if (source.indexOf("http") === 0) {
      const token = wx.getStorageSync("token");
      const downloadOptions = buildAuthenticatedDownloadOptions({ url: source, token });
      downloadOptions.success = (res) => {
        if (res.statusCode === 200) {
          doSave(res.tempFilePath);
        } else if (res.statusCode === 401) {
          wx.showToast({ title: "登录已过期，请重新登录", icon: "none" });
          this.setData({ saving: false });
        } else {
          wx.showToast({ title: "下载失败", icon: "none" });
          this.setData({ saving: false });
        }
      };
      downloadOptions.fail = (err) => {
        const errMsg = err.errMsg || "";
        if (errMsg.indexOf("url not in domain list") > -1) {
          wx.showToast({ title: "下载地址未配置合法域名", icon: "none" });
        } else if (errMsg.indexOf("timeout") > -1) {
          wx.showToast({ title: "下载超时", icon: "none" });
        } else {
          wx.showToast({ title: "下载失败", icon: "none" });
        }
        this.setData({ saving: false });
      };
      wx.downloadFile({
        url: downloadOptions.url,
        timeout: downloadOptions.timeout,
        header: downloadOptions.header,
        success: downloadOptions.success,
        fail: downloadOptions.fail
      });
    } else {
      doSave(source);
    }
  },

  // 打开文档预览（降级方案）
  openDocument(filePath) {
    const format = this.data.format || "pdf";
    wx.openDocument({
      filePath: filePath,
      fileType: format,
      showMenu: true,
      success: () => {
        wx.showToast({ title: "已打开文档", icon: "success" });
      },
      fail: () => {
        wx.showToast({ title: "打开文档失败", icon: "none" });
      }
    });
  },

  // 检查并请求相册写入权限
  ensureWritePermission() {
    return new Promise((resolve, reject) => {
      wx.getSetting({
        success: (res) => {
          const auth = res.authSetting || {};
          const status = auth["scope.writePhotosAlbum"];
          if (status === true) {
            resolve();
          } else if (status === false) {
            this.showSettingModal().then(resolve).catch(reject);
          } else {
            wx.authorize({
              scope: "scope.writePhotosAlbum",
              success: resolve,
              fail: () => this.showSettingModal().then(resolve).catch(reject)
            });
          }
        },
        fail: reject
      });
    });
  },

  showSettingModal() {
    return new Promise((resolve, reject) => {
      wx.showModal({
        title: "需要相册权限",
        content: "保存文件需要您开启相册写入权限，是否前往设置？",
        confirmText: "去设置",
        cancelText: "取消",
        success: (res) => {
          if (res.confirm) {
            wx.openSetting({
              success: (settingRes) => {
                if (settingRes.authSetting["scope.writePhotosAlbum"]) {
                  resolve();
                } else {
                  reject();
                }
              },
              fail: reject
            });
          } else {
            reject();
          }
        }
      });
    });
  },

  saveToAlbum(apiName, path) {
    return new Promise((resolve, reject) => {
      wx[apiName]({
        filePath: path,
        success: () => {
          wx.showToast({ title: "已保存到相册", icon: "success" });
          resolve();
        },
        fail: reject
      });
    });
  },

  saveLocalFile(path) {
    const apiName = this.data.isImageLike ? "saveImageToPhotosAlbum" : "saveVideoToPhotosAlbum";
    return this.saveToAlbum(apiName, path)
      .catch((err) => {
        if (this.data.isImageLike && (err.errMsg || "").indexOf("fail invalid image") > -1) {
          return this.saveToAlbum("saveVideoToPhotosAlbum", path);
        }
        throw err;
      })
      .catch(() => {
        wx.showToast({ title: "保存失败，请稍后重试", icon: "none" });
      });
  }
});
