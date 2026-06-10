const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const source = fs.readFileSync("pages/convert-document/utils/storageUpload.js", "utf8");
const apiRequests = [];
const putRequests = [];

const sandbox = {
  module: { exports: {} },
  exports: {},
  require(name) {
    if (name === "../../../utils/request") {
      return {
        request(options) {
          apiRequests.push(options);
          if (options.url === "/api/convert/upload-url") {
            return Promise.resolve({
              s3Key: "uploads/user-id/video.mp4",
              uploadUrl: "https://upload.example/video.mp4",
              headers: {}
            });
          }
          if (options.url === "/api/convert/create-job") {
            return Promise.resolve({ taskId: "video-1", status: "queued" });
          }
          return Promise.reject(new Error(`unexpected request: ${options.url}`));
        }
      };
    }
    if (name === "../../../utils/auth") {
      return {
        getToken() {
          return "token";
        },
        login() {
          return Promise.resolve({ token: "token" });
        }
      };
    }
    throw new Error(`unexpected require: ${name}`);
  },
  wx: {
    getFileSystemManager() {
      return {
        readFile(options) {
          options.success({ data: new ArrayBuffer(8) });
        }
      };
    },
    request(options) {
      putRequests.push(options);
      options.success({ statusCode: 200, header: {}, data: "" });
    }
  },
  ArrayBuffer,
  Error,
  Promise,
  RegExp,
  String,
  Uint8Array
};

vm.runInNewContext(source, sandbox, { filename: "pages/convert-document/utils/storageUpload.js" });

(async () => {
  await sandbox.module.exports.uploadAndCreateConvertJob({
    type: "video",
    filePath: "wxfile://tmp/video.mp4",
    fileName: "video.mp4",
    fileSize: 1024,
    mimeType: "video/mp4",
    targetFormat: "gif"
  });

  assert.strictEqual(putRequests.length, 1);

  const createJobRequest = apiRequests.find((item) => item.url === "/api/convert/create-job");
  assert.ok(createJobRequest, "video upload should create a conversion job");
  assert.notStrictEqual(createJobRequest.data.sourceFormat, "");
  console.log("video upload source format ok");
})();
