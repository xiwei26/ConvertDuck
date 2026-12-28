const assert = require("node:assert/strict");
const test = require("node:test");

test("用户中心登录超时、失败、重试与退出", async (t) => {
  const storage = new Map();
  const toasts = [];
  let app, page, wxLogin, api;
  let attempts = 0;
  global.App = definition => { app = definition; };
  global.getApp = () => app;
  global.Page = definition => { page = definition; };
  global.wx = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    showToast: ({ title }) => toasts.push(title),
    login(options) { attempts++; wxLogin = options; },
    request(options) { api = options; }
  };
  require("../app");
  require("../pages/profile/profile");
  const auth = require("../utils/auth");
  page.setData = values => {
    for (const [key, value] of Object.entries(values)) {
      assert.notEqual(key, "token");
      if (key === "stats.totalConversions") page.data.stats.totalConversions = value;
      else page.data[key] = value;
    }
  };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  page.onShow();
  assert.equal(attempts, 0);
  const stalled = page.handleLogin();
  page.handleLogin();
  assert.equal(attempts, 1);
  assert.equal(page.data.loggingIn, true);
  assert.equal(wxLogin.timeout, 8000);
  t.mock.timers.tick(8000);
  await stalled;
  assert.match(page.data.loginError, /微信.*超时/);
  assert.equal(page.data.loggingIn, false);
  wxLogin.success({ code: "late" });
  await flush();
  assert.equal(api, undefined);

  wx.login = ({ fail }) => fail({ errMsg: "private-detail" });
  await page.handleLogin();
  assert.equal(page.data.loginError, "微信登录失败，请重试");
  wx.login = ({ success }) => success({ code: "mock-code" });
  const slow = page.handleLogin();
  await flush();
  assert.ok(api.url.endsWith("/api/auth/login"));
  assert.equal(api.header.Authorization, undefined);
  assert.equal(api.timeout, 15000);
  t.mock.timers.tick(15000);
  await slow;
  assert.match(page.data.loginError, /服务响应超时/);
  api.success({ statusCode: 200, data: { token: "late" } });
  await flush();
  assert.equal(auth.getToken(), undefined);

  for (const [statusCode, data, expected] of [
    [504, "<html>Gateway Timeout</html>", /响应超时/],
    [503, { code: "WECHAT_CONFIG", message: "private-detail" }, /配置异常/],
    [503, { code: "LOGIN_DATABASE" }, /用户服务/],
    [400, { code: "WECHAT_CODE_INVALID" }, /凭证已失效/],
    [200, "<html>wrong proxy</html>", /返回异常/],
    [200, { token: "   " }, /返回异常/]
  ]) {
    const attempt = page.handleLogin();
    await flush();
    api.success({ statusCode, data });
    await attempt;
    assert.match(page.data.loginError, expected);
    assert.doesNotMatch(page.data.loginError, /private-detail/);
    assert.equal(page.data.loggedIn, false);
    assert.equal(page.data.loggingIn, false);
  }
  const success = { statusCode: 200, data: { token: "fresh", user: { nickname: "小鸭", totalConversions: 3 } } };
  const save = wx.setStorageSync;
  wx.setStorageSync = () => { throw new Error("private-detail"); };
  const noSpace = page.handleLogin();
  await flush();
  api.success(success);
  await noSpace;
  assert.match(page.data.loginError, /存储空间/);
  assert.deepEqual(toasts, []);
  wx.setStorageSync = save;
  const ok = page.handleLogin();
  await flush();
  api.success(success);
  await ok;
  assert.equal(page.data.loggedIn, true);
  assert.equal(page.data.loginError, "");
  assert.equal(page.data.stats.totalConversions, 3);
  assert.equal(page.data.userInfo.nickName, "小鸭");
  assert.equal(auth.getToken(), "fresh");
  assert.deepEqual(toasts, ["登录成功"]);

  page.onShow();
  assert.equal(api.header.Authorization, "Bearer fresh");
  api.success({ statusCode: 401 });
  await flush();
  assert.equal(page.data.loggedIn, false);
  assert.equal(auth.getToken(), undefined);
  assert.match(page.data.loginError, /重新登录/);

  const cancelled = auth.login();
  assert.equal(app.ensureLogin(), cancelled);
  await flush();
  auth.logout();
  api.success(success);
  await assert.rejects(cancelled, /取消登录/);
  assert.equal(auth.getToken(), undefined);
  const hidden = page.handleLogin();
  page.onHide();
  await flush();
  api.success(success);
  await hidden;
  assert.deepEqual(toasts, ["登录成功"]);
  page.onShow();
  assert.equal(page.data.loggedIn, true);
  assert.equal(page.data.loggingIn, false);
  page.resetSession();
  api.success({ statusCode: 200, data: { nickname: "旧用户" } });
  await flush();
  assert.equal(storage.size, 0);
  assert.equal(page.data.loggedIn, false);
});
