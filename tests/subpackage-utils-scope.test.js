const assert = require("assert");
const fs = require("fs");

assert.ok(!fs.existsSync("utils/convert.js"), "image-only convert helper should not live in the main package utils");
assert.ok(!fs.existsSync("utils/storageUpload.js"), "subpackage-only storage upload helper should not live in the main package utils");

assert.ok(
  fs.existsSync("pages/convert-image/utils/convert.js"),
  "image conversion helper should live inside the convert-image subpackage"
);
assert.ok(
  fs.existsSync("pages/convert-document/utils/storageUpload.js"),
  "document upload helper should live inside the convert-document subpackage"
);
assert.ok(
  fs.existsSync("pages/pdf-tools/utils/storageUpload.js"),
  "PDF tools upload helper should live inside the pdf-tools subpackage"
);

const imagePage = fs.readFileSync("pages/convert-image/convert-image.js", "utf8");
const documentPage = fs.readFileSync("pages/convert-document/convert-document.js", "utf8");
const pdfToolsPage = fs.readFileSync("pages/pdf-tools/pdf-tools.js", "utf8");

assert.ok(imagePage.includes('require("./utils/convert")'));
assert.ok(documentPage.includes('require("./utils/storageUpload")'));
assert.ok(pdfToolsPage.includes('require("./utils/storageUpload")'));

console.log("subpackage utils scope ok");
