const fs = require('fs');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const morgan = require('morgan');
const cron = require('node-cron');
const config = require('./config');
const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/user');
const convertRoutes = require('./routes/convert');
const ratesRoutes = require('./routes/rates');
const cleanup = require('./utils/cleanup');

const app = express();

// 确保临时目录存在。
fs.mkdirSync(config.uploadDir, { recursive: true });
fs.mkdirSync(config.outputDir, { recursive: true });

// 基础安全、跨域、限流和请求日志中间件。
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

// 每 10 分钟清理超过 1 小时的临时文件。
cron.schedule('*/10 * * * *', () => {
  cleanup.cleanupTempFiles();
});

// 统一 404 响应。
app.use((req, res) => {
  res.status(404).json({ message: '接口不存在' });
});

// 统一错误处理。
app.use((error, req, res, next) => {
  const status = error.status || error.statusCode || 500;
  const message = status >= 500 ? '服务器内部错误' : error.message;

  if (status >= 500) {
    console.error(error);
  }

  res.status(status).json({ message });
});

if (require.main === module) {
  app.listen(config.port, () => {
    console.log(`转换鸭后端服务已启动：http://localhost:${config.port}`);
  });
}

module.exports = app;
