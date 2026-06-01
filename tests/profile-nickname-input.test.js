const assert = require("assert");
const fs = require("fs");

const profileWxml = fs.readFileSync("pages/profile/profile.wxml", "utf8");
const profileSource = fs.readFileSync("pages/profile/profile.js", "utf8");

assert.match(
  profileWxml,
  /<input[^>]*type="nickname"[^>]*bindinput="onNicknameInput"/,
  "nickname input should sync selected WeChat nickname immediately"
);

assert.match(
  profileSource,
  /onNicknameInput\(event\)/,
  "profile page should handle nickname input events"
);

assert.match(
  profileSource,
  /wx\.setStorageSync\("userInfo", userInfo\)/,
  "nickname changes should persist to local userInfo"
);

console.log("profile nickname input ok");
