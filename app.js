// app.js
const auth = require("./utils/auth");

App({
  // 页面和上传工具共用同一次登录，失败后可立即重试。
  ensureLogin(options = {}) {
    return auth.login(options);
  }
});

