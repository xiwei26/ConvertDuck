const assert = require("assert");
const path = require("path");

const downloadPath = path.resolve(__dirname, "../utils/download.js");
require.cache[downloadPath] = {
  id: downloadPath,
  filename: downloadPath,
  loaded: true,
  exports: {
    buildAuthenticatedDownloadOptions: (options) => ({
      url: options.url,
      timeout: 180000,
      header: {
        Authorization: options.token ? `Bearer ${options.token}` : ""
      }
    })
  }
};

let page;
global.Page = (definition) => {
  page = definition;
  page.data = JSON.parse(JSON.stringify(definition.data));
  page.setData = (updates) => {
    Object.assign(page.data, updates);
  };
};

require("../pages/result/result");

page.onLoad({
  type: "document",
  format: "png",
  url: encodeURIComponent("https://api.xiwei1993.xyz/api/convert/download/123")
});

assert.strictEqual(page.data.isImageLike, true);
assert.strictEqual(page.data.isDocument, false);

console.log("result image document output ok");
