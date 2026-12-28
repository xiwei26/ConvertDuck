const fs = require('fs');
const { pipeline } = require('stream/promises');
const {
  S3Client,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand

} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const config = require('../config');

function trimTrailingSlash(value) {
  return String(value || '').replace(/\/+$/, '');
}

function createClient(endpoint) {
  const credentials = config.s3.accessKey && config.s3.secretKey
    ? {
        accessKeyId: config.s3.accessKey,
        secretAccessKey: config.s3.secretKey
      }
    : undefined;

  return new S3Client({
    region: config.s3.region,
    endpoint: trimTrailingSlash(endpoint),
    forcePathStyle: true,
    credentials,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED'
  });
}

// internalClient: 服务器到 MinIO 的内部文件传输（通常用 HTTP，不经公网代理）
const internalClient = createClient(config.s3.internalEndpoint);
// publicClient: 生成预签名 URL 给客户端/微信访问（用公网 HTTPS 地址）
const publicClient = createClient(config.s3.publicUrl);

async function checkBucket() {
  await internalClient.send(new HeadBucketCommand({ Bucket: config.s3.bucket }));
}

async function objectExists(key) {
  try {
    await internalClient.send(new HeadObjectCommand(objectParams(key)));
    return true;
  } catch (error) {
    if (error.$metadata?.httpStatusCode === 404 || error.name === 'NoSuchKey' || error.name === 'NotFound') {
      return false;
    }
    throw error;
  }
}

function objectParams(key, extra = {}) {
  return {
    Bucket: config.s3.bucket,
    Key: key,
    ...extra
  };
}

function contentDispositionFor(fileName) {
  if (!fileName) return undefined;
  const fallback = String(fileName).replace(/[^\x20-\x7E]+/g, '_').replace(/"/g, '');
  const encoded = encodeURIComponent(fileName).replace(/['()]/g, escape).replace(/\*/g, '%2A');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

async function uploadFile(key, buffer, contentType) {
  await internalClient.send(new PutObjectCommand(objectParams(key, {
    Body: buffer,
    ContentType: contentType || 'application/octet-stream'
  })));
  return { key };
}

async function uploadLocalFile(key, localPath, contentType) {
  await internalClient.send(new PutObjectCommand(objectParams(key, {
    Body: fs.createReadStream(localPath),
    ContentType: contentType || 'application/octet-stream'
  })));
  return { key };
}

async function downloadToFile(key, localPath) {
  const response = await internalClient.send(new GetObjectCommand(objectParams(key)));
  await pipeline(response.Body, fs.createWriteStream(localPath));
  return localPath;
}

async function getPresignedUploadUrl(key, expiresIn = 900) {
  const command = new PutObjectCommand(objectParams(key));
  return getSignedUrl(publicClient, command, { expiresIn });
}

async function getPresignedDownloadUrl(key, expiresIn = 300, fileName) {
  const command = new GetObjectCommand(objectParams(key, {
    ResponseContentDisposition: contentDispositionFor(fileName)
  }));
  return getSignedUrl(publicClient, command, { expiresIn });
}

async function createMultipartUpload(key, contentType) {
  const response = await internalClient.send(new CreateMultipartUploadCommand(objectParams(key, {
    ContentType: contentType || 'application/octet-stream'
  })));
  return {
    key,
    uploadId: response.UploadId
  };
}

async function getPresignedMultipartPartUrl(key, uploadId, partNumber, expiresIn = 900) {
  const command = new UploadPartCommand(objectParams(key, {
    UploadId: uploadId,
    PartNumber: Number(partNumber)
  }));
  return getSignedUrl(publicClient, command, { expiresIn });
}

async function completeMultipartUpload(key, uploadId, parts) {
  const sortedParts = parts
    .map((part) => ({
      ETag: part.eTag || part.ETag,
      PartNumber: Number(part.partNumber || part.PartNumber)
    }))
    .sort((a, b) => a.PartNumber - b.PartNumber);

  return internalClient.send(new CompleteMultipartUploadCommand(objectParams(key, {
    UploadId: uploadId,
    MultipartUpload: {
      Parts: sortedParts
    }
  })));
}

async function abortMultipartUpload(key, uploadId) {
  return internalClient.send(new AbortMultipartUploadCommand(objectParams(key, {
    UploadId: uploadId
  })));
}

async function deleteFile(key) {
  return internalClient.send(new DeleteObjectCommand(objectParams(key)));
}

module.exports = {
  checkBucket,
  objectExists,
  uploadFile,
  uploadLocalFile,
  downloadToFile,
  getPresignedUploadUrl,
  getPresignedDownloadUrl,
  createMultipartUpload,
  getPresignedMultipartPartUrl,
  completeMultipartUpload,
  abortMultipartUpload,
  deleteFile
};
