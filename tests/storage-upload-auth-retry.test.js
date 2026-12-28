const assert = require("assert");
const fs = require("fs");

const storageUpload = fs.readFileSync("pages/convert-document/utils/storageUpload.js", "utf8");
const documentPage = fs.readFileSync("pages/convert-document/convert-document.js", "utf8");
const videoPage = fs.readFileSync("pages/convert-video/convert-video.js", "utf8");

assert.ok(storageUpload.includes('require("../../../utils/auth")'), "storage upload should be able to login");
assert.ok(storageUpload.includes("ensureLoggedIn"), "storage upload should ensure a token before auth endpoints");
assert.ok(storageUpload.includes("runWithAuthRetry"), "storage upload should retry once after UNAUTHORIZED");
assert.ok(storageUpload.includes("error.message === \"UNAUTHORIZED\""), "storage upload should detect request auth failures");

assert.ok(documentPage.includes("uploadAndCreateConvertJob"));
// 视频经过受保护的 API 上传，不能用文档直传跳过服务端审核。
assert.ok(videoPage.includes("uploadWithLogin"));
let page;
let token = "old";
const sent = [];
global.Page = definition => { page = definition; };
global.wx = {
  getStorageSync: () => token,
  setStorageSync(key, value) { token = value; },
  removeStorageSync() { token = ""; },
  login({ success }) { success({ code: "temporary" }); },
  request({ url, success }) {
    assert.ok(url.endsWith("/api/auth/login"));
    success({ statusCode: 200, data: { token: "new" } });
  },
  uploadFile({ url, header, formData, success }) {
    assert.ok(url.endsWith("/api/convert/upload"));
    assert.strictEqual(formData.type, "video");
    sent.push(header.Authorization);
    success(sent.length === 1 ? { statusCode: 401 } : { statusCode: 202, data: '{"taskId":"video:12"}' });
  },
  showToast({ title }) { assert.fail(title); }
};
require("../pages/convert-video/convert-video");
page.setData = values => Object.assign(page.data, values);
page.data.videoPath = "wxfile://tmp/movie.mp4";
let polled;
page.pollProgress = id => { polled = id; };
(async () => {
  const start = page.startUpload();
  page.startUpload();
  await start;
  assert.deepStrictEqual(sent, ["Bearer old", "Bearer new"]);
  assert.strictEqual(polled, "video:12");
  console.log("storage upload auth retry checks ok");
})().catch(err => { console.error(err); process.exitCode = 1; });
