const auth = require("../../utils/auth");
const { request } = require("../../utils/request");
const { logUserAction } = require("../../utils/debug");
const { clearAppCache } = require("../../utils/cache");

Page({
  data: {
    token: "",
    loggingIn: false,
    userInfo: {
      avatarUrl: "",
      nickName: "转换鸭用户"
    },
    stats: {
      totalConversions: 0
    }
  },

  onShow() {
    const userInfo = wx.getStorageSync("userInfo") || this.data.userInfo;
    const token = auth.getToken();
    this.setData({ token, userInfo });

    // 始终通过 app.ensureLogin 确认登录态后再拉取数据，
    // 避免用可能已过期的 token 直接请求导致"登录已过期"误报。
    const app = getApp();
    if (app.ensureLogin) {
      app.ensureLogin().then(() => {
        this.setData({ token: auth.getToken() });
        this.fetchStats();
      }).catch(() => {});
    }
  },

  handleLogin() {
    const app = getApp();
    this.setData({ loggingIn: true });

    // 通过 app.ensureLogin 统一管理登录，避免重复调用
    (app.ensureLogin ? app.ensureLogin({ force: true }) : auth.login({ force: true }))
      .then(() => {
        this.setData({ token: auth.getToken() });
        wx.showToast({ title: "登录成功", icon: "success" });
        this.fetchStats();
      })
      .catch(() => {
        wx.showToast({ title: "登录失败", icon: "none" });
      })
      .finally(() => {
        this.setData({ loggingIn: false });
      });
  },

  handleLogout() {
    logUserAction("profile.handleLogout", {
      loggedIn: Boolean(this.data.token)
    });
    wx.showModal({
      title: "提示",
      content: "确定要退出登录吗？",
      success: (res) => {
        if (res.confirm) {
          auth.logout();
          this.setData({
            token: "",
            userInfo: {
              avatarUrl: "",
              nickName: "转换鸭用户"
            },
            stats: { totalConversions: 0 }
          });
          wx.showToast({ title: "已退出", icon: "none" });
        }
      }
    });
  },

  async clearCache() {
    if (this.cacheTask) return;
    logUserAction("profile.clearCache");
    wx.showLoading({ title: "清理中", mask: true });
    const task = clearAppCache();
    this.cacheTask = task;
    let title;
    try {
      const { removed, failed } = await task;
      if (failed) {
        title = removed ? "部分缓存未清理，请重试" : "清理失败，请重试";
      } else {
        title = removed ? `已清理 ${removed} 个缓存文件` : "暂无可清理的缓存";
      }
    } catch (error) {
      title = "无法读取缓存，请重试";
    }
    if (this.cacheTask !== task) return;
    this.cacheTask = null;
    wx.hideLoading();
    wx.showToast({ title, icon: "none" });
  },

  onHide() {
    if (this.cacheTask) {
      this.cacheTask = null;
      wx.hideLoading();
    }
  },

  onUnload() {
    this.onHide();
  },

  showAbout() {
    logUserAction("profile.showAbout");
    wx.showModal({
      title: "关于转换鸭",
      content: "转换鸭是一款极简的文件格式转换工具，当前版本支持图片转换、PDF转换和单位转换。我们致力于提供最便捷、最纯粹的转换体验。",
      showCancel: false,
      confirmText: "知道了"
    });
  },

  onChooseAvatar(event) {
    const avatarUrl = event.detail.avatarUrl;
    const userInfo = Object.assign({}, this.data.userInfo, { avatarUrl });
    wx.setStorageSync("userInfo", userInfo);
    this.setData({ userInfo });

    if (auth.getToken()) {
      request({ url: "/api/user/profile", method: "PUT", data: { avatarUrl } }).catch(() => {});
    }
  },

  onNicknameInput(event) {
    this.onNicknameChange(event);
  },

  onNicknameChange(event) {
    const nickName = event.detail.value || "转换鸭用户";
    const userInfo = Object.assign({}, this.data.userInfo, { nickName });
    wx.setStorageSync("userInfo", userInfo);
    this.setData({ userInfo });

    if (auth.getToken()) {
      request({ url: "/api/user/profile", method: "PUT", data: { nickname: nickName } }).catch(() => {});
    }
  },

  fetchStats() {
    if (!auth.getToken()) {
      return;
    }
    // silent: true 避免后台拉取失败时弹出"登录已过期"干扰用户
    request({ url: "/api/user/profile", silent: true })
      .then((data) => {
        const stats = data.data || data;
        const backendUserInfo = {
          avatarUrl: stats.avatarUrl || "",
          nickName: stats.nickname || "转换鸭用户"
        };
        this.setData({
          userInfo: backendUserInfo,
          stats: {
            totalConversions: stats.totalConversions || stats.total_conversions || 0
          }
        });
        wx.setStorageSync("userInfo", backendUserInfo);
      })
      .catch(() => {});
  },

  goHistory() {
    logUserAction("profile.goHistory", {
      loggedIn: Boolean(this.data.token)
    });
    wx.navigateTo({ url: "/pages/history/history" });
  }
});
