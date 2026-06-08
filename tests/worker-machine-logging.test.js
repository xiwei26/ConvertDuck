const assert = require("assert");
const fs = require("fs");

const worker = fs.readFileSync("server/src/workers/convertWorker.js", "utf8");

assert.ok(worker.includes("require('os')"), "worker should read the machine hostname");
assert.ok(worker.includes("os.hostname()"), "worker logs should include hostname");
assert.ok(worker.includes("process.pid"), "worker logs should include process id");
assert.ok(worker.includes("workerTaskId(job)"), "worker logs should include API taskId like video:123");
assert.ok(worker.includes("转换任务开始"), "worker should log when a job starts");
assert.ok(worker.includes("转换任务完成"), "worker should log when a job completes");
assert.ok(worker.includes("转换任务失败"), "worker should log failures with machine identity");

console.log("worker machine logging checks ok");
