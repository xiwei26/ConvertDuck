const assert = require("assert");

const {
  assertImageContentSafe,
  createAuditMediaToken,
  verifyAuditMediaToken,
  shouldRefreshAccessToken
} = require("../server/src/utils/wechatContentSecurity");

assert.doesNotThrow(() => assertImageContentSafe({ errcode: 0 }));
assert.doesNotThrow(() => assertImageContentSafe({
  errcode: 0,
  result: { suggest: "pass" }
}));

assert.throws(
  () => assertImageContentSafe({ errcode: 87014, errmsg: "risky content" }),
  (error) => error.status === 400 && error.message === "图片含违规信息"
);

assert.throws(
  () => assertImageContentSafe({
    errcode: 0,
    result: { suggest: "risky", label: 100 }
  }),
  (error) => error.status === 400 && error.message === "图片含违规信息"
);

assert.strictEqual(shouldRefreshAccessToken({ errcode: 40001 }), true);
assert.strictEqual(shouldRefreshAccessToken({ errcode: 42001 }), true);
assert.strictEqual(shouldRefreshAccessToken({ errcode: 87014 }), false);

const token = createAuditMediaToken("video.mp4", "secret");
assert.strictEqual(verifyAuditMediaToken("video.mp4", token, "secret"), true);
assert.strictEqual(verifyAuditMediaToken("other.mp4", token, "secret"), false);

const convertController = require("fs").readFileSync("server/src/controllers/convert.js", "utf8");
assert.ok(
  convertController.includes("storeAuditTrace(traceId, userId, s3Key, auditFilename)"),
  "audit trace should remember the local audit file name"
);
assert.ok(
  convertController.includes("JSON.stringify({ userId, s3Key, auditFilename })"),
  "audit trace should persist the local audit file name in Redis"
);
assert.ok(
  convertController.includes("shouldRemoveUploadedFile"),
  "video audit uploads should not remove the local file before callback"
);
assert.ok(
  !convertController.includes("removeAuditLocalFile(trace)"),
  "media check callback should not remove the retained local audit file immediately"
);
assert.ok(
  !convertController.includes("function removeAuditLocalFile"),
  "audit files should be removed by temp-file cleanup, not callback"
);

console.log("wechat content security helpers ok");
