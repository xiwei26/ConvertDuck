const fs = require('fs');
const path = require('path');
const multer = require('multer');
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const auth = require('../middleware/auth');
const config = require('../config');
const convertController = require('../controllers/convert');

// 确保目录存在。
fs.mkdirSync(config.uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination(req, file, cb) {
    cb(null, config.uploadDir);
  },
  filename(req, file, cb) {
    // 仅使用 UUID 命名，防止文件名注入攻击
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${uuidv4()}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }
});

// 分片上传的 multer 实例：内存存储，单片 2MB 上限
const chunkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 }
});

const router = express.Router();

router.get('/audit-media/:filename', convertController.auditMedia);
// 微信异步审核回调：XML 格式，需签名验证
router.post('/media-check-callback', express.text({ type: 'text/xml' }), convertController.auditCallback);
router.post('/check-image', auth, upload.single('file'), convertController.checkImage);
router.post('/upload-url', auth, express.json(), convertController.getUploadUrl);
router.post('/create-job', auth, express.json(), convertController.createJob);
router.post('/multipart-init', auth, express.json(), convertController.multipartInit);
router.post('/multipart-part-url', auth, express.json(), convertController.multipartPartUrl);
router.post('/multipart-complete', auth, express.json(), convertController.multipartComplete);
router.post('/upload', auth, upload.single('file'), convertController.upload);
router.post('/upload-chunk', auth, chunkUpload.single('file'), convertController.uploadChunk);
router.post('/upload-merge', auth, express.json(), convertController.uploadMerge);
router.get('/status/:taskId', auth, convertController.status);
router.get('/download/:taskId', auth, convertController.download);

module.exports = router;
