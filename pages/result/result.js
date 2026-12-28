const { BASE_URL, STORAGE_URL, request } = require("../../utils/request");
const { removeWebpFile } = require("../../utils/cache");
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
    previewFailed: false,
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

  onReady() {
    const { filePath, fileUrl, isImageLike } = this.data;
    if (!filePath && fileUrl && isImageLike) this.loadPreview();
  },

  onUnload() {
    this._unloaded = true;
    if (this._downloadTask && this._downloadTask.abort) this._downloadTask.abort();
    removeWebpFile(this.data.filePath).catch(() => {});
  },

  async loadPreview() {
    if (this.data.saving) return;
    this.setData({ saving: true, previewFailed: false });
    try {
      const filePath = await this.downloadToTempFile(this.data.fileUrl);
      if (!this._unloaded) this.setData({ filePath });
    } catch (error) {
      if (!this._unloaded) {
        this.setData({ previewFailed: true });
        this.showDownloadError(error);
      }
    } finally {
      if (!this._unloaded) this.setData({ saving: false });
    }
  },

  saveFile() {
    if (this.data.saving) return;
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

    this.setData({ saving: true });
    // 开发者工具的本地临时路径也可能以 http://tmp/ 开头。
    this.ensureWritePermission()
      .then(() => this.data.filePath || this.downloadToTempFile(source))
      .then((filePath) => { if (!this._unloaded) return this.saveLocalFile(filePath); })
      .catch((error) => { if (error && !this._unloaded) this.showDownloadError(error); })
      .finally(() => { if (!this._unloaded) this.setData({ saving: false }); });
  },

  shareOriginal() {
    if (this.data.filePath) this.shareFile(this.data.filePath, "转换鸭.webp");
  },

  shareFile(filePath, fileName) {
    if (typeof wx.shareFileMessage !== "function") {
      wx.showToast({ title: "请升级微信或在电脑端保存", icon: "none" });
      return;
    }
    wx.shareFileMessage({
      filePath,
      fileName,
      fail: (err) => {
        if (!/cancel/i.test(err.errMsg || "")) wx.showToast({ title: "转发失败，请在电脑端保存", icon: "none" });
      }
    });
  },

  saveDocumentFile(source) {
    this.setData({ saving: true });

    const doSave = (tempFilePath) => {
      if (this._unloaded) return;
      const open = () => this.data.format === "zip"
        ? this.shareFile(tempFilePath, "转换鸭-全部页面.zip")
        : this.openDocument(tempFilePath);
      if (wx.saveFileToDisk) {
        wx.saveFileToDisk({
          filePath: tempFilePath,
          success: () => {
            wx.showToast({ title: "已保存到本地", icon: "success" });
          },
          fail: (err) => {
            if (!/cancel/i.test(err.errMsg || "")) open();
          },
          complete: () => {
            if (!this._unloaded) this.setData({ saving: false });
          }
        });
        return;
      }

      open();
      this.setData({ saving: false });
    };

    if (!this.data.filePath) {
      this.downloadToTempFile(source)
        .then(doSave)
        .catch((error) => {
          if (this._unloaded) return;
          this.showDownloadError(error);
          this.setData({ saving: false });
        });
      return;
    }

    doSave(source);
  },

  resolveDownloadSource(source) {
    if (source.indexOf(STORAGE_URL + "/") === 0) return Promise.resolve(source);
    if (source.indexOf(BASE_URL + "/") !== 0) return Promise.reject(new Error("INVALID_URL"));
    const apiPath = source.slice(BASE_URL.length);
    const history = /^\/api\/user\/history\/\d+\/download$/.test(apiPath);
    if (!history && !/^\/api\/convert\/download\/[\w%:-]+$/.test(apiPath)) {
      return Promise.reject(new Error("INVALID_URL"));
    }
    return request({ url: history ? apiPath : `${apiPath}?redirect=0`, silent: true })
      .then((data) => {
        const payload = data.data || data;
        if (!payload.downloadUrl || payload.downloadUrl.indexOf(STORAGE_URL + "/") !== 0) {
          throw new Error("下载地址生成失败");
        }
        return payload.downloadUrl;
      });
  },

  downloadToTempFile(source) {
    return this.resolveDownloadSource(source)
      .then((downloadSource) => new Promise((resolve, reject) => {
        if (this._unloaded) return reject(new Error("CANCELLED"));
        const token = wx.getStorageSync("token");
        const downloadOptions = buildAuthenticatedDownloadOptions({ url: downloadSource, token });

        this._downloadTask = wx.downloadFile({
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
              const error = new Error("DOWNLOAD_FAILED");
              error.statusCode = res.statusCode;
              reject(error);
            }
          },
          fail: reject,
          complete: () => { this._downloadTask = null; }
        });
      }));
  },

  showDownloadError(error) {
    const errMsg = error && (error.errMsg || error.message || "");
    if (error && (error.code === "UNAUTHORIZED" || errMsg === "UNAUTHORIZED")) {
      wx.showToast({ title: "登录已过期，请重新登录", icon: "none" });
    } else if (error && [404, 410].includes(error.statusCode)) {
      wx.showToast({ title: "文件已过期或不存在，请重新转换", icon: "none" });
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
        if (this.data.format === "gif" && (err.errMsg || "").indexOf("fail invalid image") > -1) {
          return this.saveToAlbum("saveVideoToPhotosAlbum", path);
        }
        throw err;
      })
      .catch(() => {
        wx.showToast({ title: "保存失败，请稍后重试", icon: "none" });
      });
  }
});
