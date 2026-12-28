const assert = require("assert");
const fs = require("fs");

function read(file) {
  return fs.readFileSync(file, "utf8");
}

const config = read("server/src/config/index.js");
const routes = read("server/src/routes/convert.js");
const controller = read("server/src/controllers/convert.js");
const worker = read("server/src/workers/convertWorker.js");
const queueService = read("server/src/services/convertQueues.js");
const app = read("server/src/app.js");
const requestUtil = read("utils/request.js");
const storageUploadUtil = read("pages/convert-document/utils/storageUpload.js");
const videoPage = read("pages/convert-video/convert-video.js");
const documentPage = read("pages/convert-document/convert-document.js");
const resultPage = read("pages/result/result.js");
const envExample = read("server/.env.example");
const packageJson = JSON.parse(read("server/package.json"));
const storage = read("server/src/services/storage.js");

assert.ok(config.includes("s3:"), "server config should expose S3 settings");
assert.ok(config.includes("workerRoles"), "server config should parse WORKER_ROLES");

assert.ok(storage.includes("PutObjectCommand"), "storage service should support presigned direct uploads");
assert.ok(storage.includes("UploadPartCommand"), "storage service should support multipart part URLs");
assert.ok(storage.includes("CompleteMultipartUploadCommand"), "storage service should complete multipart uploads");
assert.ok(storage.includes("downloadToFile"), "storage service should download inputs for workers");
assert.ok(storage.includes("uploadLocalFile"), "storage service should upload conversion outputs");

assert.ok(routes.includes("/upload-url"), "convert routes should expose upload-url");
assert.ok(routes.includes("/create-job"), "convert routes should expose create-job");
assert.ok(routes.includes("/multipart-init"), "convert routes should expose multipart init");
assert.ok(routes.includes("/multipart-part-url"), "convert routes should expose multipart part URL");
assert.ok(routes.includes("/multipart-complete"), "convert routes should expose multipart complete");

assert.ok(controller.includes("getUploadUrl"), "convert controller should implement getUploadUrl");
assert.ok(controller.includes("createJob"), "convert controller should implement createJob");
assert.ok(controller.includes("multipartInit"), "convert controller should implement multipartInit");
assert.ok(controller.includes("multipartPartUrl"), "convert controller should implement multipartPartUrl");
assert.ok(controller.includes("multipartComplete"), "convert controller should implement multipartComplete");
assert.ok(queueService.includes("convert:document"), "queue service should define document queue");
assert.ok(queueService.includes("convert:video"), "queue service should define video queue");
assert.ok(controller.includes("getQueueForType"), "controller should enqueue by conversion type");
assert.ok(controller.includes("getPresignedDownloadUrl"), "download should redirect to a presigned storage URL");
assert.ok(controller.includes("redirect === '0'"), "download should support JSON presigned URL responses");

assert.ok(worker.includes("convertQueues"), "worker should use shared conversion queues");
assert.ok(worker.includes("workerRoles"), "worker should select queues by WORKER_ROLES");
assert.ok(worker.includes("storage.downloadToFile"), "worker should download inputs from S3");
assert.ok(worker.includes("storage.uploadLocalFile"), "worker should upload outputs to S3");
assert.ok(queueService.includes("timeout: 180000"), "worker queue timeout should include S3 transfer time");

assert.ok(!app.includes("node-cron"), "API app should not use node-cron for local temp-file cleanup");
assert.ok(app.includes("cleanupTempFiles"), "API app should schedule retained audit media cleanup");

assert.ok(requestUtil.includes("STORAGE_URL"), "request utility should expose the storage domain");
assert.ok(storageUploadUtil.includes("/api/convert/upload-url"), "upload utility should request presigned upload URLs");
assert.ok(storageUploadUtil.includes("/api/convert/create-job"), "upload utility should create jobs after storage upload");
assert.ok(videoPage.includes("/api/convert/upload"), "video page should use API upload so the server can audit media before MinIO");
assert.ok(videoPage.includes("uploadWithLogin") && requestUtil.includes("Authorization"), "video API upload should include the auth token via the shared uploader");
assert.ok(documentPage.includes("uploadAndCreateConvertJob"), "document page should use storage upload flow");
assert.ok(resultPage.includes("redirect=0"), "result page should request a fresh storage download URL");

assert.ok(envExample.includes("S3_ENDPOINT="));
assert.ok(envExample.includes("S3_PUBLIC_URL="));
assert.ok(envExample.includes("WORKER_ROLES="));

assert.ok(packageJson.dependencies["@aws-sdk/client-s3"]);
assert.ok(packageJson.dependencies["@aws-sdk/s3-request-presigner"]);

console.log("multi-machine backend architecture checks ok");
