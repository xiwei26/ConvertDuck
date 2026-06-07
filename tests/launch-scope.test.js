const assert = require("assert");
const fs = require("fs");

const appConfig = JSON.parse(fs.readFileSync("app.json", "utf8"));
const indexSource = fs.readFileSync("pages/index/index.js", "utf8");
const profileSource = fs.readFileSync("pages/profile/profile.js", "utf8");
const indexWxml = fs.readFileSync("pages/index/index.wxml", "utf8");

const subPackageRoots = (appConfig.subPackages || []).map((item) => item.root);

assert.ok(subPackageRoots.includes("pages/convert-image"));
assert.ok(subPackageRoots.includes("pages/unit-convert"));
assert.ok(subPackageRoots.includes("pages/convert-document"));
assert.ok(subPackageRoots.includes("pages/convert-video"));

assert.ok(indexSource.includes("PDF转换"));
assert.ok(indexSource.includes("/pages/convert-document/convert-document"));
assert.ok(indexSource.includes("/pages/convert-video/convert-video"));
assert.ok(
  indexSource.indexOf("/pages/convert-video/convert-video") !==
    indexSource.lastIndexOf("/pages/convert-video/convert-video")
);
assert.ok(profileSource.includes("PDF转换"));
assert.ok(!profileSource.includes("视频"));

console.log("launch scope ok");
