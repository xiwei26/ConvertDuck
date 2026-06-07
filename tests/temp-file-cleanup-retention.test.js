const assert = require("assert");
const fs = require("fs");

const cleanup = fs.readFileSync("server/src/utils/cleanup.js", "utf8");
const app = fs.readFileSync("server/src/app.js", "utf8");

assert.ok(cleanup.includes("ONE_DAY"), "temp-file cleanup should use a one-day retention constant");
assert.ok(
  cleanup.includes("24 * 60 * 60 * 1000"),
  "retained audit media should be cleaned only after one day"
);
assert.ok(
  app.includes("cleanupTempFiles"),
  "API process should schedule retained temp-file cleanup"
);
assert.ok(
  app.includes("setInterval(cleanupTempFiles"),
  "temp-file cleanup should run periodically while the API is running"
);
assert.ok(!app.includes("node-cron"), "cleanup should not reintroduce node-cron");

console.log("temp file cleanup retention checks ok");
