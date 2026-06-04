const { BASE_URL, request } = require("../../utils/request");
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

    if (this.data.isDocument) {
      this.saveDocumentFile(source);
      return;
    }

    this.ensureWritePermission()
      .then(() => {
        this.setData({ saving: true });
        if (source.indexOf("http") === 0) {
          this.downloadToTempFile(source)
            .then((tempFilePath) => this.saveLocalFile(tempFilePath))
            .catch((error) => this.showDownloadError(error))
            .finally(() => {
              this.setData({ saving: false });
            });
          return;
        }

        this.saveLocalFile(source).finally(() => {
          this.setData({ saving: false });
        });
      })
      .catch(() => {});
  },

  saveDocumentFile(source) {
    this.setData({ saving: true });

    const doSave = (tempFilePath) => {
      if (wx.saveFileToDisk) {
        wx.saveFileToDisk({
          filePath: tempFilePath,
          success: () => {
            wx.showToast({ title: "已保存到本地", icon: "success" });
          },
          fail: () => {
            this.openDocument(tempFilePath);
          },
          complete: () => {
            this.setData({ saving: false });
          }
        });
        return;
      }

      this.openDocument(tempFilePath);
      this.setData({ saving: false });
    };

    if (source.indexOf("http") === 0) {
      this.downloadToTempFile(source)
        .then(doSave)
        .catch((error) => {
          this.showDownloadError(error);
          this.setData({ saving: false });
        });
      return;
    }

    doSave(source);
  },

  resolveDownloadSource(source) {
    const apiPrefix = `${BASE_URL}/api/convert/download/`;
    if (source.indexOf(apiPrefix) !== 0) {
      return Promise.resolve(source);
    }

    const apiPath = source.slice(BASE_URL.length);
    const separator = apiPath.indexOf("?") === -1 ? "?" : "&";
    return request({ url: `${apiPath}${separator}redirect=0` })
      .then((data) => {
        const payload = data.data || data;
        if (!payload.downloadUrl) {
          throw new Error("下载地址生成失败");
        }
        return payload.downloadUrl;
      });
  },

  downloadToTempFile(source) {
    return this.resolveDownloadSource(source)
      .then((downloadSource) => new Promise((resolve, reject) => {
        const token = wx.getStorageSync("token");
        const downloadOptions = buildAuthenticatedDownloadOptions({ url: downloadSource, token });

        wx.downloadFile({
          url: downloadOptions.url,
          timeout: downloadOptions.timeout,
          header: downloadOptions.header,
          success: (res) => {
            if (res.statusCode === 200) {
              resolve(res.tempFilePath);
            } else if (res.statusCode === 401) {
              const error = new Error("UNAUTHORIZED");
              error.code = "UNAUTHORIZED";
              reject(error);
            } else {
              reject(new Error(`DOWNLOAD_STATUS_${res.statusCode}`));
            }
          },
          fail: reject
        });
      }));
  },

  showDownloadError(error) {
    const errMsg = error && (error.errMsg || error.message || "");
    if (error && error.code === "UNAUTHORIZED") {
      wx.showToast({ title: "登录已过期，请重新登录", icon: "none" });
    } else if (errMsg.indexOf("url not in domain list") > -1) {
      wx.showToast({ title: "下载地址未配置合法域名", icon: "none" });
    } else if (errMsg.indexOf("timeout") > -1) {
      wx.showToast({ title: "下载超时", icon: "none" });
    } else {
      wx.showToast({ title: "下载失败", icon: "none" });
    }
  },

  openDocument(filePath) {
    const format = this.data.format || "pdf";
    wx.openDocument({
      filePath,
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
