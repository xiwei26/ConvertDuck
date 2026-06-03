const assert = require("assert");
const path = require("path");

const requestPath = path.resolve(__dirname, "../utils/request.js");
let requestedUrl = "";

require.cache[requestPath] = {
  id: requestPath,
  filename: requestPath,
  loaded: true,
  exports: {
    request: async (options) => {
      requestedUrl = options.url;
      return {
        currencies: ["CNY", "USD", "EUR", "JPY", "GBP", "KRW"],
        factors: [1, 8, 10, 0.05, 9, 0.006],
        date: "2026-06-03"
      };
    }
  }
};

let page;
global.Page = (definition) => {
  page = definition;
  page.data = JSON.parse(JSON.stringify(definition.data));
  page.setData = (updates, callback) => {
    Object.assign(page.data, updates);
    if (callback) callback();
  };
};

require("../pages/unit-convert/unit-convert");

async function run() {
  page.onTypeChange({
    currentTarget: {
      dataset: {
        index: 4
      }
    }
  });

  await Promise.resolve();

  assert.strictEqual(requestedUrl, "/api/rates/latest");
  assert.strictEqual(page.data.rateStatusText, "参考汇率 2026-06-03 更新");
  assert.strictEqual(page.data.result, "0.125");
}

run()
  .then(() => {
    console.log("unit convert exchange rates ok");
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
