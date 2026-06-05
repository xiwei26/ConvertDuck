const jwt = require('jsonwebtoken');
const config = require('../config');

// JWT 验证中间件，从 Authorization: Bearer <token> 提取并校验令牌。
module.exports = function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : header;

  if (!token) {
    return res.status(401).json({ message: '未登录' });
  }

  try {
    req.user = jwt.verify(token, config.jwtSecret);
    return next();
  } catch (error) {
    // 打印 jwt 验证的具体错误，方便排查密钥不一致等问题
    console.error('[auth] JWT 验证失败:', error.message);
    return res.status(401).json({ message: '登录已过期' });
  }
};
