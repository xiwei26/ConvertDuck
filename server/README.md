# 转转鸭后端服务

这是 ConvertDuck / 转转鸭的小程序后端服务，提供微信登录、用户信息、转换任务、转换历史和文件下载接口。

## 环境要求

- Node.js 18+，推荐 Node.js 20 LTS
- MySQL 8+
- Redis 6+
- FFmpeg

## 本地启动

安装依赖：

```bash
cd server
npm install
```

创建 `server/.env`：

```env
NODE_ENV=development
PORT=3000
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=
DB_NAME=convertduck
REDIS_URL=redis://localhost:6379
JWT_SECRET=your-jwt-secret-here
WX_APPID=your-wx-appid
WX_SECRET=your-wx-secret
PUBLIC_BASE_URL=https://api.xiwei1993.xyz
WECHAT_VIDEO_MEDIA_TYPE=2
EXCHANGE_RATE_API_URL=https://api.frankfurter.dev/v2/rates
EXCHANGE_RATE_CACHE_TTL_MS=21600000
```

`PUBLIC_BASE_URL` 必须是微信服务器可以访问的 HTTPS 域名，用于 `/wxa/media_check_async` 拉取待检测的视频文件。

创建数据库：

```sql
CREATE DATABASE convertduck CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

执行数据库迁移：

```bash
npm run migrate
```

启动 API 服务：

```bash
npm start
```

启动转换 Worker：

```bash
npm run worker
```

健康检查：

```bash
curl http://127.0.0.1:3000/health
```

## 部署教程

后端部署教程见：

[../docs/backend-deployment.md](../docs/backend-deployment.md)

当前正式 API 域名是 `https://api.xiwei1993.xyz`。部署教程覆盖云服务器准备、Node.js、MySQL、Redis、FFmpeg、`.env`、数据库迁移、PM2 常驻运行、HTTPS 域名配置、小程序合法域名配置和常见问题排查。

## 主要接口

- `GET /health`：健康检查。
- `GET /api/rates/latest`：获取 Frankfurter 实时参考汇率，后端会缓存后返回小程序使用。
- `POST /api/auth/login`：微信 code 登录，返回 JWT。
- `GET /api/user/profile`：获取用户信息，需要 `Authorization: Bearer <token>`。
- `GET /api/user/history`：获取最近 10 条转换记录。
- `POST /api/convert/check-image`：上传图片并调用微信内容安全接口审核，文件字段名为 `file`。
- `GET /api/convert/audit-media/:filename`：供微信内容安全接口拉取待检测多媒体文件，必须带签名 `token`。
- `POST /api/convert/upload`：上传文件并创建转换任务，文件字段名为 `file`。
- `POST /api/convert/upload-chunk`：上传分片。
- `POST /api/convert/upload-merge`：合并分片并创建转换任务。
- `GET /api/convert/status/:taskId`：查询任务状态和进度。
- `GET /api/convert/download/:taskId`：下载转换结果。
