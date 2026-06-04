const assert = require("assert");

const {
  DOWNLOAD_TIMEOUT_MS,
  buildAuthenticatedDownloadOptions
} = require("../utils/download");

const options = buildAuthenticatedDownloadOptions({
  url: "https://api.xiwei1993.xyz/api/convert/download/123",
  token: "test-token"
});

assert.strictEqual(options.url, "https://api.xiwei1993.xyz/api/convert/download/123");
assert.strictEqual(options.timeout, DOWNLOAD_TIMEOUT_MS);
assert.ok(options.timeout >= 180000);
assert.deepStrictEqual(options.header, {
  Authorization: "Bearer test-token"
});

const anonymousOptions = buildAuthenticatedDownloadOptions({
  url: "https://api.xiwei1993.xyz/api/convert/download/123",
  token: ""
});

assert.deepStrictEqual(anonymousOptions.header, {
  Authorization: ""
});

const storageOptions = buildAuthenticatedDownloadOptions({
  url: "https://files.xiwei1993.xyz/convertduck/outputs/1/file.gif?X-Amz-Signature=test",
  token: "test-token"
});

assert.deepStrictEqual(storageOptions.header, {
  Authorization: ""
});

console.log("result download options ok");
