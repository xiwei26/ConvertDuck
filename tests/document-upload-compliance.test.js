const assert = require("assert");
const fs = require("fs");

const documentPage = fs.readFileSync("pages/convert-document/convert-document.js", "utf8");
const documentWxml = fs.readFileSync("pages/convert-document/convert-document.wxml", "utf8");
const storageUpload = fs.readFileSync("pages/convert-document/utils/storageUpload.js", "utf8");
const convertController = fs.readFileSync("server/src/controllers/convert.js", "utf8");
const converter = fs.readFileSync("server/src/services/converter.js", "utf8");

assert.ok(documentPage.includes("DOC_MAX_SIZE = 20 * 1024 * 1024"));
assert.ok(documentPage.includes('extension: ["pdf", "png", "jpg", "jpeg", "doc", "docx", "xls", "xlsx", "ppt", "pptx"]'));
assert.ok(documentPage.includes("checkImageContent"));
assert.ok(documentPage.includes('type: "document"'));
assert.ok(documentPage.includes("sourceFormat"));
assert.ok(documentPage.includes("targetFormat"));
assert.ok(documentPage.includes("uploadAndCreateConvertJob"));
assert.ok(storageUpload.includes("/api/convert/upload-url"));
assert.ok(storageUpload.includes("/api/convert/multipart-init"));
assert.ok(storageUpload.includes("/api/convert/multipart-complete"));
assert.ok(storageUpload.includes("/api/convert/create-job"));
assert.ok(documentWxml.includes("支持 PDF、PNG、JPG、Word、Excel、PPT 格式"));

assert.ok(convertController.includes("const DOC_MAX_SIZE = 20 * 1024 * 1024"));
assert.ok(convertController.includes("'application/pdf'"));
assert.ok(convertController.includes("allowedDocMime"));
assert.ok(convertController.includes("validDocumentConversions"));
assert.ok(convertController.includes("pdf: ['docx', 'png', 'jpg']"));
assert.ok(convertController.includes("png: ['pdf']"));
assert.ok(convertController.includes("jpg: ['pdf']"));
assert.ok(convertController.includes("jpeg: ['pdf']"));
assert.ok(convertController.includes("docx: ['pdf']"));

assert.ok(converter.includes("imageToPdf"));
assert.ok(converter.includes("sourceFormat === 'png' || sourceFormat === 'jpg' || sourceFormat === 'jpeg'"));

console.log("document upload compliance checks ok");
