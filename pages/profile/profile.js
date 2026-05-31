const auth = require("../../utils/auth");
const { request } = require("../../utils/request");

Page({
  data: {
    token: "",
    loggingIn: false,
    userInfo: {
      avatarUrl: "",
      nickName: "转转鸭用户"
    },
    stats: {
      totalConversions: 0
    }
  },

  onShow() {
    const userInfo = wx.getStorageSync("userInfo") || this.data.userInfo;
    this.setData({
      token: auth.getToken(),
      userInfo
    });
    this.fetchStats();
  },

  handleLogin() {
    this.setData({ loggingIn: true });
    auth
      .login()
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

  onChooseAvatar(event) {
    const userInfo = {
      ...this.data.userInfo,
      avatarUrl: event.detail.avatarUrl
    };
    wx.setStorageSync("userInfo", userInfo);
    this.setData({ userInfo });
  },

  onNicknameBlur(event) {
    const nickName = event.detail.value || "转转鸭用户";
    const userInfo = {
      ...this.data.userInfo,
      nickName
    };
    wx.setStorageSync("userInfo", userInfo);
    this.setData({ userInfo });
  },

  fetchStats() {
    if (!auth.getToken()) {
      return;
    }
    request({ url: "/api/user/stats" })
      .then((data) => {
        const stats = data.data || data;
        this.setData({
          stats: {
            totalConversions: stats.totalConversions || stats.total_conversions || 0
          }
        });
      })
      .catch(() => {});
  },

  goHistory() {
    wx.navigateTo({ url: "/pages/history/history" });
  }
});
