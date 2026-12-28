const { request } = require("../../../utils/request");
const auth = require("../../../utils/auth");

const DIRECT_UPLOAD_LIMIT = 5 * 1024 * 1024;
const DEFAULT_PART_SIZE = 5 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 180000;

const MIME_BY_EXT = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  mp4: "video/mp4",
  mov: "video/quicktime",
  avi: "video/x-msvideo",
  webm: "video/webm"
};

function fileExt(fileName, fallback) {
  const parts = String(fileName || "").split(".");
  if (parts.length > 1) return parts.pop().toLowerCase();
  return String(fallback || "").replace(/^\./, "").toLowerCase();
}

function inferSourceFormat(fileName, sourceFormat) {
  return fileExt(fileName, sourceFormat);
}

function withSourceFormat(data, sourceFormat) {
  const normalized = String(sourceFormat || "").trim().toLowerCase();
  if (normalized) {
    data.sourceFormat = normalized;
  }
  return data;
}

function inferMimeType(fileName, type, sourceFormat) {
  const ext = fileExt(fileName, sourceFormat);
  if (MIME_BY_EXT[ext]) return MIME_BY_EXT[ext];
  return type === "video" ? "video/mp4" : "application/octet-stream";
}

function readFile(fs, filePath, position, length) {
  return new Promise((resolve, reject) => {
    const options = { filePath, success: resolve, fail: reject };
    if (typeof position === "number") options.position = position;
    if (typeof length === "number") options.length = length;
    fs.readFile(options);
  });
}

function responseBodyText(data) {
  if (!data) return "";
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) {
    const bytes = new Uint8Array(data);
    let text = "";
    for (let index = 0; index < bytes.length; index++) {
      text += String.fromCharCode(bytes[index]);
    }
    return text;
  }
  if (typeof data === "object") {
    try {
      return JSON.stringify(data);
    } catch (error) {
      return "";
    }
  }
  return String(data);
}

function xmlValue(text, tagName) {
  const match = String(text || "").match(new RegExp(`<${tagName}>([^<]*)</${tagName}>`, "i"));
  return match ? match[1] : "";
}

function extractUploadErrorMessage(res) {
  const statusCode = res && res.statusCode ? res.statusCode : "未知";
  const bodyText = responseBodyText(res && res.data);
  const code = xmlValue(bodyText, "Code");
  const message = xmlValue(bodyText, "Message");
  const detail = [code, message].filter(Boolean).join("：");
  return detail ? `上传失败：${statusCode} ${detail}` : `上传失败：${statusCode}`;
}

function putObject(url, data, headers) {
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: "PUT",
      data,
      timeout: UPLOAD_TIMEOUT_MS,
      dataType: "text",
      responseType: "text",
      header: headers || {},
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res);
          return;
        }
        reject(new Error(extractUploadErrorMessage(res)));
      },
      fail: reject
    });
  });
}

function headerValue(headers, name) {
  const target = name.toLowerCase();
  const foundKey = Object.keys(headers || {}).find((key) => key.toLowerCase() === target);
  return foundKey ? headers[foundKey] : "";
}

function normalizeETag(value) {
  return String(value || "").replace(/^W\//, "").trim();
}

function progress(callback, value, text) {
  if (typeof callback === "function") {
    callback(value, text);
  }
}

function ensureLoggedIn() {
  if (auth.getToken()) {
    return Promise.resolve();
  }
  return auth.login();
}

function runWithAuthRetry(operation) {
  return ensureLoggedIn()
    .then(operation)
    .catch((error) => {
      if (error && error.message === "UNAUTHORIZED") {
        return auth.login().then(operation);
      }
      throw error;
    });
}

async function directUpload(options) {
  const fs = wx.getFileSystemManager();
  const sourceFormat = inferSourceFormat(options.fileName, options.sourceFormat);
  const mimeType = options.mimeType || inferMimeType(options.fileName, options.type, sourceFormat);

  progress(options.onProgress, 5, "准备上传...");
  const ticket = await runWithAuthRetry(() => request({
    url: "/api/convert/upload-url",
    method: "POST",
    data: withSourceFormat({
      type: options.type,
      fileName: options.fileName,
      fileSize: options.fileSize,
      mimeType
    }, sourceFormat)
  }));

  const uploadInfo = ticket.data || ticket;
  progress(options.onProgress, 20, "读取文件...");
  const fileData = await readFile(fs, options.filePath);

  progress(options.onProgress, 35, "上传文件...");
  await putObject(uploadInfo.uploadUrl, fileData.data, uploadInfo.headers);
  progress(options.onProgress, 80, "上传完成");

  return {
    s3Key: uploadInfo.s3Key,
    mimeType
  };
}

async function multipartUpload(options) {
  const fs = wx.getFileSystemManager();
  const sourceFormat = inferSourceFormat(options.fileName, options.sourceFormat);
  const mimeType = options.mimeType || inferMimeType(options.fileName, options.type, sourceFormat);

  progress(options.onProgress, 5, "初始化上传...");
  const initResult = await runWithAuthRetry(() => request({
    url: "/api/convert/multipart-init",
    method: "POST",
    data: withSourceFormat({
      type: options.type,
      fileName: options.fileName,
      fileSize: options.fileSize,
      mimeType
    }, sourceFormat)
  }));

  const multipart = initResult.data || initResult;
  const partSize = Number(multipart.partSize || DEFAULT_PART_SIZE);
  const totalParts = Math.ceil(options.fileSize / partSize);
  const parts = [];

  for (let index = 0; index < totalParts; index++) {
    const partNumber = index + 1;
    const position = index * partSize;
    const length = Math.min(partSize, options.fileSize - position);

    progress(options.onProgress, Math.round(index / totalParts * 75), `上传分片 ${partNumber}/${totalParts}`);
    const chunk = await readFile(fs, options.filePath, position, length);
    const partTicket = await runWithAuthRetry(() => request({
      url: "/api/convert/multipart-part-url",
      method: "POST",
      data: {
        s3Key: multipart.s3Key,
        uploadId: multipart.uploadId,
        partNumber
      }
    }));

    const partInfo = partTicket.data || partTicket;
    const putResult = await putObject(partInfo.uploadUrl, chunk.data, partInfo.headers);
    const eTag = normalizeETag(headerValue(putResult.header, "etag"));
    if (!eTag) {
      throw new Error("上传分片响应缺少 ETag");
    }
    parts.push({ partNumber, eTag });

    progress(options.onProgress, Math.round(partNumber / totalParts * 80), `上传分片 ${partNumber}/${totalParts}`);
  }

  progress(options.onProgress, 82, "合并文件...");
  await runWithAuthRetry(() => request({
    url: "/api/convert/multipart-complete",
    method: "POST",
    data: {
      s3Key: multipart.s3Key,
      uploadId: multipart.uploadId,
      parts
    }
  }));

  return {
    s3Key: multipart.s3Key,
    mimeType
  };
}

async function uploadFileToStorage(options) {
  if (options.fileSize <= DIRECT_UPLOAD_LIMIT) {
    return directUpload(options);
  }
  return multipartUpload(options);
}

async function uploadAndCreateConvertJob(options) {
  const uploaded = await uploadFileToStorage(options);
  const sourceFormat = inferSourceFormat(options.fileName, options.sourceFormat);

  const job = await runWithAuthRetry(() => request({
    url: "/api/convert/create-job",
    method: "POST",
    data: withSourceFormat({
      type: options.type,
      s3Key: uploaded.s3Key,
      fileName: options.fileName,
      fileSize: options.fileSize,
      mimeType: uploaded.mimeType,
      targetFormat: options.targetFormat,
      ...(options.targetFormat === "docx" ? { wordMode: options.wordMode || "layout" } : {}),
      startTime: options.startTime || 0,
      duration: options.duration || 5,
      width: options.width || 480,
      fps: options.fps || 12,
      pageSize: options.pageSize || "default"
    }, sourceFormat)
  }));

  return job.data || job;
}

module.exports = {
  DIRECT_UPLOAD_LIMIT,
  DEFAULT_PART_SIZE,
  inferMimeType,
  uploadFileToStorage,
  uploadAndCreateConvertJob
};
