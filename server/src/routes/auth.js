const express = require('express');
const authController = require('../controllers/auth');

const router = express.Router();

// POST /api/auth/login - 微信 code 登录。
router.post('/login', authController.login);

module.exports = router;
