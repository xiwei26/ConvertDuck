const assert = require("node:assert/strict");
const sharp = require("../server/node_modules/sharp");
const { convertImageByCanvas } = require("../pages/convert-image/utils/convert");
const { removeWebpFile } = require("../utils/cache");

const files = new Map();
const draws = [];
let uri;
let edge = 2;
let failWrite = false;
let nativeFormat;
const canvas = {
  createImage() {
    return { width: edge, height: edge, set src(path) { this.onload(); } };
  },
  getContext() {
    return {
      fillRect() { draws.push(this.fillStyle); },
      drawImage() { draws.push("image"); }
    };
  },
  toDataURL(type, quality) {
    assert.equal(type, "image/webp");
    assert.equal(quality, 0.75);
    return uri;
  }
};

global.wx = {
  env: { USER_DATA_PATH: "wxfile://usr" },
  createSelectorQuery() {
    return {
      in() { return this; },
      select() { return this; },
      node() { return this; },
      exec(fn) { fn([{ node: canvas }]); }
    };
  },
  canvasToTempFilePath({ fileType, success }) {
    nativeFormat = fileType;
    success({ tempFilePath: "wxfile://tmp/out." + fileType });
  },
  getFileSystemManager() {
    return {
      writeFile({ filePath, data, encoding, success, fail }) {
        assert.equal(encoding, "base64");
        files.set(filePath, Buffer.from(data, encoding));
        if (failWrite) fail({ errMsg: "disk full" });
        else success();
      },
      readFile({ filePath, position, length, success }) {
        const bytes = files.get(filePath).subarray(position, position + length);
        success({ data: Uint8Array.from(bytes).buffer });
      },
      unlink({ filePath, success }) {
        files.delete(filePath);
        success();
      }
    };
  }
};

function convert(format) {
  return convertImageByCanvas({}, { filePath: "input.jpg", format, quality: 0.75 });
}

async function run() {
  const sample = sharp({ create: { width: 2, height: 2, channels: 4, background: "#ff33ee99" } });
  const webp = await sample.clone().webp().toBuffer();
  const png = await sample.clone().png().toBuffer();
  for (const bytes of [
    webp,
    await sample.clone().webp({ lossless: true }).toBuffer(),
    await sample.clone().removeAlpha().webp().toBuffer()
  ]) {
    uri = "data:image/webp;base64," + bytes.toString("base64");
    const result = await convert("webp");
    assert.equal(nativeFormat, undefined);
    assert.equal(result.format, "webp");
    assert.match(result.tempFilePath, /\.webp$/);
    const saved = files.get(result.tempFilePath);
    assert.deepEqual(saved, bytes);
    assert.equal((await sharp(saved).metadata()).format, "webp");
    await removeWebpFile(result.tempFilePath);
  }
  for (uri of [
    "data:image/png;base64," + png.toString("base64"),
    "data:image/webp;base64," + png.toString("base64"),
    "data:image/webp;base64," + webp.subarray(0, 30).toString("base64")
  ]) {
    await assert.rejects(convert("webp"), /PNG 或 JPG/);
    assert.equal(files.size, 0);
  }

  uri = "data:image/webp;base64," + webp.toString("base64");
  failWrite = true;
  await assert.rejects(convert("webp"), /清理缓存/);
  assert.equal(files.size, 0);
  failWrite = false;
  let page;
  global.Page = definition => { page = definition; };
  require("../pages/convert-image/convert-image");
  page.setData = update => Object.assign(page.data, update);
  page.setData({ imagePath: "input.jpg", targetFormat: "webp", quality: 75 });
  wx.getStorageSync = () => "demo";
  wx.uploadFile = opts => opts.success({ statusCode: 200, data: '{"safe":true}' });
  const notices = [];
  wx.showToast = ({ title }) => notices.push(title);
  wx.navigateTo = ({ fail }) => fail();
  await page.startConvert();
  assert.equal(page.data.converting, false);
  assert.deepEqual(notices, ["无法打开结果页，请重试"]);
  assert.equal(files.size, 0);

  let outputPath;
  wx.navigateTo = ({ url, success }) => {
    outputPath = decodeURIComponent(url.split("&path=")[1]);
    success();
  };
  await page.startConvert();
  assert.deepEqual(files.get(outputPath), webp);
  await removeWebpFile(outputPath);

  edge = 5000;
  await assert.rejects(convert("webp"), /尺寸过大/);
  edge = 2;
  delete canvas.toDataURL;
  await assert.rejects(convert("webp"), /PNG 或 JPG/);
  assert.equal(nativeFormat, undefined);

  draws.length = 0;
  await convert("png");
  assert.equal(nativeFormat, "png");
  assert.deepEqual(draws, ["image"]);
  draws.length = 0;
  await convert("jpg");
  assert.equal(nativeFormat, "jpg");
  assert.deepEqual(draws, ["#FFFFFF", "image"]);
  console.log("image export bytes and fallback ok");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
