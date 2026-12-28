const auth = require("../../utils/auth");
const { request } = require("../../utils/request");
const { logUserAction } = require("../../utils/debug");
const { clearAppCache } = require("../../utils/cache");

function defaultUser() {
  return { avatarUrl: "", nickName: "转换鸭用户" };
}

Page({
  data: {
    loggedIn: false,
    loggingIn: false,
    loginError: "",
    userInfo: defaultUser(),
    stats: {
      totalConversions: 0
    }
  },

  onShow() {
    this.visible = true;
    const loggedIn = Boolean(auth.getToken());
    this.setData({
      loggedIn,
      loggingIn: Boolean(this.loginTask),
      loginError: "",
      userInfo: (loggedIn && wx.getStorageSync("userInfo")) || defaultUser(),
      "stats.totalConversions": 0
    });
    if (loggedIn) this.fetchStats();
  },

  async handleLogin() {
    if (this.loginTask || this.data.loggedIn) return;
    this.setData({ loggingIn: true, loginError: "" });
    let data;
    try {
      this.loginTask = getApp().ensureLogin({ force: true });
      data = await this.loginTask;
    } catch (error) {
      if (this.visible) this.setData({ loginError: error instanceof auth.LoginError ? error.message : "登录失败，请重试" });
      return;
    } finally {
      this.loginTask = null;
      if (this.visible) this.setData({ loggingIn: false });
    }
    if (!this.visible || !auth.getToken()) return;
    this.setData({ loggedIn: true });
    wx.showToast({ title: "登录成功", icon: "success" });
    if (data.user) this.applyProfile(data.user);
    else this.fetchStats();
  },

  resetSession(loginError = "") {
    this.profileTask = null;
    auth.logout();
    this.setData({
      loggedIn: false,
      loginError,
      userInfo: defaultUser(),
      stats: { totalConversions: 0 }
    });
  },

  handleLogout() {
    logUserAction("profile.handleLogout", {
      loggedIn: this.data.loggedIn
    });
    wx.showModal({
      title: "提示",
      content: "确定要退出登录吗？",
      success: (res) => {
        if (res.confirm) {
          this.resetSession();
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
    this.visible = false;
    this.profileTask = null;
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

  applyProfile(stats) {
    const backendUserInfo = {
      avatarUrl: stats.avatarUrl || "",
      nickName: stats.nickname || "转换鸭用户"
    };
    this.setData({
      userInfo: backendUserInfo,
      "stats.totalConversions": stats.totalConversions || stats.total_conversions || 0
    });
    try {
      wx.setStorageSync("userInfo", backendUserInfo);
    } catch {
      wx.showToast({ title: "资料未缓存，请检查存储空间", icon: "none" });
    }
  },

  async fetchStats() {
    const token = auth.getToken();
    if (!token) return;
    const task = request({ url: "/api/user/profile", silent: true, timeout: 15000 });
    this.profileTask = task;
    try {
      const data = await task;
      if (this.profileTask !== task || auth.getToken() !== token) return;
      this.applyProfile(data.data || data);
    } catch (error) {
      if (this.profileTask !== task) return;
      const current = auth.getToken();
      if (current && current !== token) return;
      if (!current) {
        this.resetSession("登录已失效，请重新登录");
      } else {
        wx.showToast({ title: "资料加载失败，请稍后重试", icon: "none" });
      }
    } finally {
      if (this.profileTask === task) this.profileTask = null;
    }
  },

  goHistory() {
    logUserAction("profile.goHistory", {
      loggedIn: this.data.loggedIn
    });
    wx.navigateTo({ url: "/pages/history/history" });
  }
});
