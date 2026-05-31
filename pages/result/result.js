const { buildAuthenticatedDownloadOptions } = require("../../utils/download");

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

    // 先确保有相册写入权限，再执行保存
    this.ensureWritePermission()
      .then(() => {
        this.setData({ saving: true });
        if (source.indexOf("http") === 0) {
          const token = wx.getStorageSync("token");
          wx.downloadFile({
            ...buildAuthenticatedDownloadOptions({ url: source, token }),
            success: (res) => {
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
            },
            fail: (err) => {
              const errMsg = err.errMsg || "";
              if (errMsg.indexOf("url not in domain list") > -1) {
                wx.showToast({ title: "下载地址未配置合法域名", icon: "none" });
              } else if (errMsg.indexOf("timeout") > -1) {
                wx.showToast({ title: "下载超时", icon: "none" });
              } else {
                wx.showToast({ title: "下载失败", icon: "none" });
              }
              this.setData({ saving: false });
            }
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

  // 检查并请求相册写入权限
  ensureWritePermission() {
    return new Promise((resolve, reject) => {
      wx.getSetting({
        success: (res) => {
          const auth = res.authSetting || {};
          if (auth["scope.writePhotosAlbum"] === true) {
            // 已授权，直接继续
            resolve();
          } else if (auth["scope.writePhotosAlbum"] === false) {
            // 用户曾经拒绝过，需要引导去设置页开启
            wx.showModal({
              title: "相册权限已关闭",
              content: "保存文件需要您开启相册写入权限，是否前往设置？",
              confirmText: "去设置",
              cancelText: "取消",
              success: (modalRes) => {
                if (modalRes.confirm) {
                  wx.openSetting({
                    success: (settingRes) => {
                      if (settingRes.authSetting["scope.writePhotosAlbum"]) {
                        resolve();
                      } else {
                        reject();
                      }
                    },
                    fail: () => reject()
                  });
                } else {
                  reject();
                }
              }
            });
          } else {
            // 首次使用，主动请求授权
            wx.authorize({
              scope: "scope.writePhotosAlbum",
              success: () => resolve(),
              fail: () => {
                // 用户拒绝授权
                wx.showModal({
                  title: "需要相册权限",
                  content: "保存文件需要您授权相册写入权限，是否前往设置？",
                  confirmText: "去设置",
                  cancelText: "取消",
                  success: (modalRes) => {
                    if (modalRes.confirm) {
                      wx.openSetting({
                        success: (settingRes) => {
                          if (settingRes.authSetting["scope.writePhotosAlbum"]) {
                            resolve();
                          } else {
                            reject();
                          }
                        },
                        fail: () => reject()
                      });
                    } else {
                      reject();
                    }
                  }
                });
              }
            });
          }
        },
        fail: () => reject()
      });
    });
  },

  saveLocalFile(path) {
    if (this.data.isImageLike) {
      return new Promise((resolve) => {
        wx.saveImageToPhotosAlbum({
          filePath: path,
          success: () => {
            wx.showToast({ title: "已保存到相册", icon: "success" });
            resolve();
          },
          fail: (err) => {
            const msg = err.errMsg || "";
            // 如果是未识别文件类型，尝试用 saveVideoToPhotosAlbum 兜底
            if (msg.indexOf("fail invalid image") > -1) {
              wx.saveVideoToPhotosAlbum({
                filePath: path,
                success: () => {
                  wx.showToast({ title: "已保存到相册", icon: "success" });
                  resolve();
                },
                fail: () => {
                  wx.showToast({ title: "保存失败，请稍后重试", icon: "none" });
                  resolve();
                }
              });
              return;
            }
            wx.showToast({ title: "保存失败，请稍后重试", icon: "none" });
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
          wx.showToast({ title: "保存失败，请稍后重试", icon: "none" });
          resolve();
        }
      });
    });
  }
});
