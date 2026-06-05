// app.js
const auth = require("./utils/auth");

App({
  loginPromise: null,

  onLaunch() {
    // 不再自动静默登录，各页面按需调用 ensureLogin()
  },

  // 静默登录：如果本地没有 token 则自动通过 wx.login 获取。
  // 返回 Promise，调用方可等待登录完成。
  ensureLogin(options = {}) {
    const token = auth.getToken();
    if (token && !options.force) return Promise.resolve(token);

    // 防止并发调用
    if (!this.loginPromise) {
      this.loginPromise = auth.login(options)
        .then((data) => {
          this.loginPromise = null;
          return data;
        })
        .catch((err) => {
          this.loginPromise = null;
          throw err;
        });
    }
    return this.loginPromise;
  }
});

