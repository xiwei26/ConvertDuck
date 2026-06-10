const assert = require("assert");
const fs = require("fs");

const storageUpload = fs.readFileSync("pages/convert-document/utils/storageUpload.js", "utf8");
const documentPage = fs.readFileSync("pages/convert-document/convert-document.js", "utf8");
const videoPage = fs.readFileSync("pages/convert-video/convert-video.js", "utf8");

assert.ok(storageUpload.includes('require("../../../utils/auth")'), "storage upload should be able to login");
assert.ok(storageUpload.includes("ensureLoggedIn"), "storage upload should ensure a token before auth endpoints");
assert.ok(storageUpload.includes("runWithAuthRetry"), "storage upload should retry once after UNAUTHORIZED");
assert.ok(storageUpload.includes("error.message === \"UNAUTHORIZED\""), "storage upload should detect request auth failures");

assert.ok(documentPage.includes("uploadAndCreateConvertJob"));
assert.ok(videoPage.includes("uploadAndCreateConvertJob"));

console.log("storage upload auth retry checks ok");
