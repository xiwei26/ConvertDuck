const assert = require("assert");
const fs = require("fs");
const path = require("path");

const requestPath = path.resolve(__dirname, "../utils/request.js");
const storageUploadPath = path.resolve(__dirname, "../pages/convert-document/utils/storageUpload.js");
const debugPath = path.resolve(__dirname, "../utils/debug.js");
const pagePath = path.resolve(__dirname, "../pages/convert-video/convert-video.js");

require.cache[requestPath] = {
  id: requestPath,
  filename: requestPath,
  loaded: true,
  exports: {
    BASE_URL: "https://api.xiwei1993.xyz",
    request() {
      return Promise.resolve({
        status: "completed",
        progress: 100
      });
    }
  }
};

require.cache[storageUploadPath] = {
  id: storageUploadPath,
  filename: storageUploadPath,
  loaded: true,
  exports: {
    inferMimeType() {
      return "video/mp4";
    },
    uploadAndCreateConvertJob() {
      return Promise.resolve({ taskId: "video-1" });
    }
  }
};

require.cache[debugPath] = {
  id: debugPath,
  filename: debugPath,
  loaded: true,
  exports: {
    logUserAction() {}
  }
};

let pageDefinition;
let navigatedTo = "";

global.Page = (definition) => {
  pageDefinition = definition;
};

global.wx = {
  navigateTo(options) {
    navigatedTo = options.url;
  }
};

delete require.cache[pagePath];
require(pagePath);

const page = {
  ...pageDefinition,
  data: {
    ...JSON.parse(JSON.stringify(pageDefinition.data)),
    videoPath: "wxfile://tmp/video.mp4",
    videoSize: 1024,
    duration: 6,
    uploading: true,
    progress: 85,
    progressText: "转换中 80%",
    taskId: "video-1",
    pollTimer: 123
  },
  setData(updates) {
    Object.assign(this.data, updates);
  }
};

page.pollProgress("video-1");

Promise.resolve()
  .then(() => {
    assert.ok(navigatedTo.includes("/pages/result/result?type=video&format=gif"));
    assert.strictEqual(page.data.uploading, false);
    assert.strictEqual(page.data.videoPath, "");
    assert.strictEqual(page.data.videoSize, 0);
    assert.strictEqual(page.data.duration, 10);
    assert.strictEqual(page.data.progress, 0);
    assert.strictEqual(page.data.progressText, "");
    assert.strictEqual(page.data.taskId, "");

    const wxml = fs.readFileSync("pages/convert-video/convert-video.wxml", "utf8");
    assert.ok(wxml.includes("开始转换"));
    assert.ok(!wxml.includes("开始转换"));
    console.log("video completion reset ok");
  });
