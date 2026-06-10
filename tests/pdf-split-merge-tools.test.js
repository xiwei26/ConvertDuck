const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { PDFDocument } = require("../server/node_modules/pdf-lib");
const converter = require("../server/src/services/converter");

async function writePdf(filePath, pageCount) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([200, 200]);
  }
  fs.writeFileSync(filePath, await doc.save());
}

async function readPageCount(filePath) {
  const doc = await PDFDocument.load(fs.readFileSync(filePath));
  return doc.getPageCount();
}

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "convertduck-pdf-tools-"));

  try {
    const source = path.join(tmpDir, "source.pdf");
    const first = path.join(tmpDir, "first.pdf");
    const second = path.join(tmpDir, "second.pdf");
    await writePdf(source, 5);
    await writePdf(first, 2);
    await writePdf(second, 3);

    assert.deepStrictEqual(
      converter.parsePages("1-3, 3, 5", 5),
      [1, 2, 3, 5],
      "page parser should expand ranges and de-duplicate in user order"
    );
    assert.deepStrictEqual(
      converter.parsePages("0, 6, 2", 5),
      [2],
      "page parser should ignore pages outside the source document"
    );

    const splitProgress = [];
    const splitResult = await converter.pdfSplit(source, { pages: "2-4" }, (progress) => {
      splitProgress.push(progress);
    });
    assert.strictEqual(await readPageCount(splitResult.outputPath), 3);
    assert.strictEqual(splitResult.totalPages, 5);
    assert.strictEqual(splitResult.extractedPages, 3);
    assert.strictEqual(splitProgress[0], 10);
    assert.strictEqual(splitProgress[splitProgress.length - 1], 100);

    await assert.rejects(
      () => converter.pdfSplit(source, { pages: "9-10" }),
      /文件共 5 页/
    );

    const mergeProgress = [];
    const mergeResult = await converter.pdfMerge([first, second], {}, (progress) => {
      mergeProgress.push(progress);
    });
    assert.strictEqual(await readPageCount(mergeResult.outputPath), 5);
    assert.strictEqual(mergeResult.totalFiles, 2);
    assert.strictEqual(mergeResult.totalPages, 5);
    assert.strictEqual(mergeProgress[mergeProgress.length - 1], 100);

    const appConfig = JSON.parse(fs.readFileSync("app.json", "utf8"));
    assert.ok(
      appConfig.subPackages.some((pkg) => pkg.root === "pages/pdf-tools" && pkg.pages.includes("pdf-tools")),
      "app.json should register the PDF tools page as a subpackage"
    );

    const pdfToolsWxml = fs.readFileSync("pages/pdf-tools/pdf-tools.wxml", "utf8");
    assert.ok(
      !pdfToolsWxml.includes(".toFixed("),
      "WXML should use preformatted file size labels instead of template method calls"
    );
    assert.ok(
      !pdfToolsWxml.includes('<button class="btn-move"') && !pdfToolsWxml.includes('<button class="btn-remove"'),
      "merge file row controls should avoid native button default sizing"
    );
    assert.ok(
      pdfToolsWxml.includes("file-action-btn") && pdfToolsWxml.includes("file-action-placeholder"),
      "merge file row controls should use fixed-size action slots"
    );

    const pdfToolsPage = fs.readFileSync("pages/pdf-tools/pdf-tools.js", "utf8");
    assert.ok(pdfToolsPage.includes("formatSize"), "PDF tools page should format file sizes in JS");
    assert.ok(
      pdfToolsPage.includes("clearSplitPollTimer") && pdfToolsPage.includes("clearMergePollTimer"),
      "PDF tools page should clear polling timers when leaving the page"
    );

    const convertController = fs.readFileSync("server/src/controllers/convert.js", "utf8");
    assert.ok(
      convertController.includes("operation: body.operation"),
      "document jobs should pass operation through to the worker"
    );
    assert.ok(
      convertController.includes("pages: body.pages"),
      "PDF split jobs should pass pages through to the worker"
    );

    const pdfToolsWxss = fs.readFileSync("pages/pdf-tools/pdf-tools.wxss", "utf8");
    assert.ok(
      pdfToolsWxss.includes("grid-template-columns: minmax(0, 1fr) auto;"),
      "merge file rows should reserve a separate action column"
    );
    assert.ok(
      pdfToolsWxss.includes(".file-action-btn") && pdfToolsWxss.includes("flex: 0 0 52rpx;"),
      "merge file row actions should keep fixed tap-target dimensions"
    );

    console.log("pdf split merge tools checks ok");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})();
