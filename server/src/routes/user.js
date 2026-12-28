const express = require('express');
const auth = require('../middleware/auth');
const userController = require('../controllers/user');

const router = express.Router();

// 用户相关接口均需要登录。
router.get('/profile', auth, userController.profile);
router.put('/profile', auth, userController.update);
router.get('/history', auth, userController.history);
router.get('/history/:id/download', auth, userController.historyDownload);

module.exports = router;
