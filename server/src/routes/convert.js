const fs = require('fs');
const path = require('path');
const multer = require('multer');
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const auth = require('../middleware/auth');
const config = require('../config');
const convertController = require('../controllers/convert');

// 确保上传目录存在。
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
  limits: {
    fileSize: 50 * 1024 * 1024
  }
});

const router = express.Router();

router.post('/upload', auth, upload.single('file'), convertController.upload);
router.get('/status/:taskId', auth, convertController.status);
router.get('/download/:taskId', auth, convertController.download);

module.exports = router;
