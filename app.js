// app.js
const auth = require("./utils/auth");

App({
  onLaunch() {
    this.ensureLogin();
  },

  // 静默登录：如果本地没有 token 则自动通过 wx.login 获取
  ensureLogin() {
    const token = auth.getToken();
    if (token) return; // 已有 token，不重复登录

    auth.login().catch(() => {
      // 静默登录失败不阻塞用户，后续 API 调用会收到 401 并引导用户手动登录
    });
  }
});

