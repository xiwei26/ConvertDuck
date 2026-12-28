const assert = require("node:assert/strict");

const events = [];
let page;
let token;
let responses;
let loginSuccess;
global.wx = {
  getStorageSync: () => token,
  setStorageSync(key, value) { token = value; },
  removeStorageSync() { token = ""; },
  login({ success }) {
    events.push("login");
    loginSuccess = () => success({ code: "temporary-code" });
  },
  request({ url, success }) {
    assert.ok(url.endsWith("/api/auth/login"));
    events.push("session");
    success({ statusCode: 200, data: { token: "fresh" } });
  },
  uploadFile({ url, filePath, header, success }) {
    assert.ok(url.endsWith("/api/convert/check-image"));
    assert.equal(filePath, "wxfile://test.png");
    events.push(header.Authorization);
    success(responses.shift());
  },
  getFileSystemManager: () => ({ statSync: () => ({ size: 36 }) }),
  showToast({ title }) { events.push(title); }
};
global.Page = definition => { page = definition; };
require("../pages/convert-document/convert-document");
page.setData = update => Object.assign(page.data, update);
page.uploadAndCreateJob = () => events.push("pdf");
page.setData({ sourceFormat: "png", targetFormat: "pdf", filePath: "wxfile://test.png" });

const safe = { statusCode: 200, data: '{"safe":true}' };
const unauthorized = { statusCode: 401, data: "{}" };
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

async function run() {
  responses = [safe];
  const first = page.startConvert();
  page.startConvert();
  await nextTurn();
  assert.deepEqual(events, ["login"]);
  loginSuccess();
  await first;
  assert.deepEqual(events, ["login", "session", "Bearer fresh", "pdf"]);

  token = "stale";
  responses = [unauthorized, safe];
  events.length = 0;
  page.setData({ uploading: false });
  const retry = page.startConvert();
  await nextTurn();
  assert.deepEqual(events, ["Bearer stale", "login"]);
  loginSuccess();
  await retry;
  assert.deepEqual(events, ["Bearer stale", "login", "session", "Bearer fresh", "pdf"]);

  responses = [unauthorized, unauthorized];
  events.length = 0;
  page.setData({ uploading: false });
  const failed = page.startConvert();
  await nextTurn();
  loginSuccess();
  await failed;
  assert.equal(token, "");
  assert.equal(page.data.uploading, false);
  assert.deepEqual(events, ["Bearer fresh", "login", "session", "Bearer fresh", "登录已过期，请重新登录"]);

  token = "fresh";
  for (const data of ["invalid json", "{}", '{"safe":false}']) {
    events.length = 0;
    responses = [{ statusCode: 200, data }];
    await page.startConvert();
    assert.equal(page.data.uploading, false);
    assert.equal(events[0], "Bearer fresh");
    assert.ok(!events.includes("pdf"));
  }
  token = "";
  events.length = 0;
  wx.login = ({ fail }) => queueMicrotask(() => fail({ errMsg: "wx.login:fail" }));
  await page.startConvert();
  assert.equal(page.data.uploading, false);
  assert.deepEqual(events, ["登录失败，请稍后重试"]);

  events.length = 0;
  page.setData({ sourceFormat: "docx" });
  await page.startConvert();
  assert.deepEqual(events, ["pdf"]);
  console.log("image security login order and authorization retry ok");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
