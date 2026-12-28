const assert = require("assert");
const fs = require("fs");

const appConfig = JSON.parse(fs.readFileSync("app.json", "utf8"));
const profileSource = fs.readFileSync("pages/profile/profile.js", "utf8");
const indexWxml = fs.readFileSync("pages/index/index.wxml", "utf8");

const subPackageRoots = (appConfig.subPackages || []).map((item) => item.root);

assert.ok(subPackageRoots.includes("pages/convert-image"));
assert.ok(subPackageRoots.includes("pages/unit-convert"));
assert.ok(subPackageRoots.includes("pages/convert-document"));
assert.ok(subPackageRoots.includes("pages/convert-video"));

let home;
global.Page = def => { home = def; };
require("../pages/index/index");
assert.ok(indexWxml.includes("PDF转换"));
const category = root => home.data.categories.find(item => item.path === `/pages/${root}/${root}`);
for (const root of ["convert-document", "pdf-tools", "convert-image", "unit-convert"]) {
  assert.equal(category(root).enabled, true);
}
const video = category("convert-video");
assert.equal(video.enabled, false);
let hint;
global.wx = { showToast: ({ title }) => { hint = title; }, navigateTo: () => assert.fail("video is disabled") };
home.onCategoryTap({ currentTarget: { dataset: { item: video } } });
assert.equal(hint, "即将上线");
assert.ok(profileSource.includes("PDF转换"));
assert.ok(!profileSource.includes("视频"));

console.log("launch scope ok");
