const assert = require("assert");
const fs = require("fs");

const authUtil = fs.readFileSync("utils/auth.js", "utf8");
const app = fs.readFileSync("app.js", "utf8");
const profilePage = fs.readFileSync("pages/profile/profile.js", "utf8");

assert.ok(
  authUtil.includes("function login(options = {})"),
  "auth.login should accept options"
);
assert.ok(
  authUtil.includes("const force = Boolean(options.force)"),
  "auth.login should support force refresh"
);
assert.ok(
  authUtil.includes("if (existingToken && !force)"),
  "auth.login should only reuse local token when not forced"
);
assert.ok(
  app.includes("ensureLogin(options = {})"),
  "app.ensureLogin should forward login options"
);
assert.ok(
  app.includes("auth.login(options)"),
  "app.ensureLogin should call auth.login with options"
);
assert.ok(
  profilePage.includes("ensureLogin({ force: true })") || profilePage.includes("auth.login({ force: true })"),
  "manual profile login should force a fresh token"
);

console.log("auth force login checks ok");
