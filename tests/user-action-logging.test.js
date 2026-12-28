const assert = require("assert");
const fs = require("fs");

const expectedFiles = {
  "components/navigation-bar/navigation-bar.js": [
    "navigation.back",
    "navigation.home"
  ],
  "pages/index/index.js": [
    "index.categoryTap"
  ],
  "pages/convert-image/convert-image.js": [
    "convert-image.chooseImage",
    "convert-image.selectFormat",
    "convert-image.startConvert"
  ],
  "pages/convert-document/convert-document.js": [
    "convert-document.chooseDocument",
    "convert-document.selectFormat",
    "convert-document.startConvert"
  ],
  "pages/convert-video/convert-video.js": [
    "convert-video.chooseVideo",
    "convert-video.startUpload"
  ],
  "pages/unit-convert/unit-convert.js": [
    "unit-convert.typeChange",
    "unit-convert.swapUnits"
  ],
  "pages/result/result.js": [
    "result.saveFile"
  ],
  "pages/history/history.js": [
    "history.openRecord"
  ],
  "pages/profile/profile.js": [
    "profile.goHistory",
    "profile.clearCache",
    "profile.showAbout",
    "profile.handleLogout"
  ]
};

const debugSource = fs.readFileSync("utils/debug.js", "utf8");
// 首页仅保留一组分类入口，确保现有点击事件都有埋点。
const indexWxml = fs.readFileSync("pages/index/index.wxml", "utf8");
const taps = [...indexWxml.matchAll(/bindtap="([^"]+)"/g)].map(match => match[1]);
assert.deepStrictEqual(taps, ["onCategoryTap"]);
assert.ok(debugSource.includes("function logUserAction"));
assert.ok(debugSource.includes("[ConvertDuck UI]"));

Object.entries(expectedFiles).forEach(([file, actions]) => {
  const source = fs.readFileSync(file, "utf8");
  assert.ok(source.includes("logUserAction"), `${file} should import or use logUserAction`);
  actions.forEach((action) => {
    assert.ok(source.includes(`"${action}"`), `${file} should log ${action}`);
  });
});

console.log("user action logging ok");
