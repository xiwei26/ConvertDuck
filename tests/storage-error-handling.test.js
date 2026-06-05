const assert = require("assert");
const fs = require("fs");

const controller = fs.readFileSync("server/src/controllers/convert.js", "utf8");
const docs = fs.readFileSync("docs/backend-deployment.md", "utf8");

assert.ok(controller.includes("handleStorageError"), "convert controller should map storage failures");
assert.ok(controller.includes("NoSuchBucket"), "missing bucket should produce an actionable error");
assert.ok(controller.includes("config.s3.bucket"), "missing bucket message should include configured bucket name");
assert.ok(controller.includes("文件存储"), "storage failures should be user-facing, not generic 500");

assert.ok(docs.includes("multipart-init 返回 500"));
assert.ok(docs.includes("mc mb --ignore-existing local/convertduck"));

console.log("storage error handling checks ok");
