const fs = require('fs');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const morgan = require('morgan');
const config = require('./config');

if (process.env.NODE_ENV === 'production' && config.jwtSecret === 'your-jwt-secret-here') {
  throw new Error('请先在 server/.env 配置独立的 JWT_SECRET');
}

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/user');
const convertRoutes = require('./routes/convert');
const ratesRoutes = require('./routes/rates');
const { cleanupTempFiles } = require('./utils/cleanup');

const app = express();

// 信任 Nginx/Caddy 反向代理的 X-Forwarded-* 头
app.set('trust proxy', 1);

fs.mkdirSync(config.uploadDir, { recursive: true });
fs.mkdirSync(config.outputDir, { recursive: true });

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(morgan('combined'));
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false
}));

app.get('/health', (req, res) => {
  res.json({ ok: true });
});

app.use('/api/auth', authRoutes);
app.use('/api/user', userRoutes);
app.use('/api/convert', convertRoutes);
app.use('/api/rates', ratesRoutes);

app.use((req, res) => {
  res.status(404).json({ message: '接口不存在' });
});

app.use((error, req, res, next) => {
  const status = error.status || error.statusCode || 500;
  const message = status >= 500 ? '服务器内部错误' : error.message;

  if (status >= 500) {
    console.error(error);
  }

  res.status(status).json({ message });
});

if (require.main === module) {
  cleanupTempFiles();
  setInterval(cleanupTempFiles, 60 * 60 * 1000);

  app.listen(config.port, config.apiHost, () => {
    console.log(`转换鸭后端服务已启动：http://${config.apiHost}:${config.port}`);
  });
}

module.exports = app;
