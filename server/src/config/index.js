const path = require('path');
const dotenv = require('dotenv');

// 读取 server/.env 中的运行配置。
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function parseWorkerRoles() {
  const raw = Object.prototype.hasOwnProperty.call(process.env, 'WORKER_ROLES')
    ? process.env.WORKER_ROLES
    : 'video,document';

  return String(raw || '')
    .split(',')
    .map((role) => role.trim())
    .filter(Boolean);
}

module.exports = {
  port: Number(process.env.PORT || 3000),
  db: {
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'convertduck'
  },
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  jwtSecret: process.env.JWT_SECRET || 'your-jwt-secret-here',
  wx: {
    appid: process.env.WX_APPID || '',
    secret: process.env.WX_SECRET || '',
    videoMediaType: Number(process.env.WECHAT_VIDEO_MEDIA_TYPE || 2),
    callbackToken: process.env.WX_MESSAGE_TOKEN || process.env.WX_CALLBACK_TOKEN || ''
  },
  publicBaseUrl: process.env.PUBLIC_BASE_URL || 'https://api.xiwei1993.xyz',
  exchangeRates: {
    apiUrl: process.env.EXCHANGE_RATE_API_URL || 'https://api.frankfurter.dev/v2/rates',
    ttlMs: Number(process.env.EXCHANGE_RATE_CACHE_TTL_MS || 6 * 60 * 60 * 1000)
  },
  s3: {
    endpoint: process.env.S3_ENDPOINT || 'http://localhost:9000',
    internalEndpoint: process.env.S3_INTERNAL_ENDPOINT || process.env.S3_ENDPOINT || 'http://localhost:9000',
    accessKey: process.env.S3_ACCESS_KEY || '',
    secretKey: process.env.S3_SECRET_KEY || '',
    bucket: process.env.S3_BUCKET || 'convertduck',
    region: process.env.S3_REGION || 'us-east-1',
    publicUrl: process.env.S3_PUBLIC_URL || process.env.S3_ENDPOINT || 'http://localhost:9000'
  },
  workerRoles: parseWorkerRoles(),
  uploadDir: path.resolve(__dirname, '../../tmp/uploads'),
  outputDir: path.resolve(__dirname, '../../tmp/outputs')
};
