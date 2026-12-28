const assert = require("node:assert/strict");
const { createWebpPath, removeWebpFile } = require("../utils/cache");

const dir = "wxfile://usr";
const stale = "convertduck-image-1780000000000-a123.webp";
const missing = "convertduck-image-1780000000001-b456.webp";
const locked = "convertduck-image-1780000000002-c789.webp";
const userFiles = ["picture.webp", "avatar.png", "convertduck-image-custom.webp", "report.pdf", "../" + stale];
let files = [];
let reads = 0;
let loading = 0;
let page;
const deleted = [];
const messages = [];
const storage = new Map([["token", "keep"], ["userInfo", { nickName: "鸭" }]]);
const manager = {
  readdir({ dirPath, success, fail }) {
    assert.equal(dirPath, dir);
    reads++;
    if (!files) return fail({ errCode: 1300013 });
    success({ files });
  },
  unlink({ filePath, success, fail }) {
    if (filePath === dir + "/" + locked) return fail({ errCode: 1300013 });
    if (filePath === dir + "/" + missing) return fail({ errCode: 1300002 });
    deleted.push(filePath);
    success();
  }
};
global.wx = {
  env: { USER_DATA_PATH: dir },
  getFileSystemManager: () => manager,
  clearStorageSync: () => storage.clear(),
  removeStorageSync: (key) => storage.delete(key),
  showLoading: () => { loading++; },
  hideLoading: () => { loading--; },
  showToast({ title }) {
    assert.equal(loading, 0);
    messages.push(title);
  }
};
global.Page = (definition) => { page = definition; };
require("../pages/profile/profile");

async function run() {
  const current = createWebpPath();
  files = [...userFiles, current.slice(dir.length + 1), stale, missing];
  await Promise.all([page.clearCache(), page.clearCache()]);
  assert.equal(reads, 1);
  assert.deepEqual(deleted, [dir + "/" + stale]);
  assert.match(messages.pop(), /已清理 1 个/);
  assert.equal(storage.get("token"), "keep");
  assert.deepEqual(storage.get("userInfo"), { nickName: "鸭" });

  assert.equal(await removeWebpFile(dir + "/picture.webp"), false);
  assert.equal(await removeWebpFile(dir + "/" + stale), false);
  assert.equal(await removeWebpFile(current), true);
  assert.equal(await removeWebpFile(current), false);
  assert.deepEqual(deleted, [dir + "/" + stale, current]);

  files = [...userFiles, missing];
  await page.clearCache();
  assert.match(messages.pop(), /暂无/);
  files = [locked, stale];
  await page.clearCache();
  assert.match(messages.pop(), /部分缓存未清理/);
  files = [locked];
  await page.clearCache();
  assert.match(messages.pop(), /清理失败/);
  files = null;
  await page.clearCache();
  assert.match(messages.pop(), /无法读取缓存/);

  files = [];
  const pending = page.clearCache();
  page.onHide();
  await pending;
  assert.equal(loading, 0);
  assert.equal(messages.length, 0);
  console.log("profile cache checks ok");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
