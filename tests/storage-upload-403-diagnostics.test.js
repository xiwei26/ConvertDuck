const assert = require("assert");
const fs = require("fs");

const storageService = fs.readFileSync("server/src/services/storage.js", "utf8");
const uploadUtil = fs.readFileSync("utils/storageUpload.js", "utf8");

assert.ok(storageService.includes("getPresignedUploadUrl"));
assert.ok(
  storageService.includes("new PutObjectCommand(objectParams(key))"),
  "direct presigned upload URL should not require a signed Content-Type header"
);

assert.ok(uploadUtil.includes("extractUploadErrorMessage"));
assert.ok(uploadUtil.includes("res.data"));
assert.ok(uploadUtil.includes("res.statusCode"));
assert.ok(uploadUtil.includes('dataType: "text"'));
assert.ok(uploadUtil.includes('responseType: "text"'));
assert.ok(uploadUtil.includes("上传失败"));

console.log("storage upload 403 diagnostics checks ok");
