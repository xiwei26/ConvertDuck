# 转换鸭后端服务

在一台服务器上运行两个 Node.js 进程。API 负责微信登录、用户信息、文件授权和任务管理。Worker 从本机 Redis 消费文档和视频任务，读写本机对象存储，并将历史记录写入 MySQL。

**已有服务器先看[原地迁移](../docs/backend-deployment.md#已有服务器原地迁移)**。保留数据库、队列、存储卷和原有凭据。将旧内网地址改为回环地址，删除 Nginx 中指向已下线服务器的转发。完整安装流程见[单机部署指南](../docs/backend-deployment.md)。

## 环境要求

- Node.js 24、npm
- MySQL、Redis、MinIO 或兼容 S3 的本机对象存储
- LibreOffice、Poppler、中文字体和 FFmpeg
- 生产环境使用 Nginx 和 PM2

## 本地启动

在仓库根目录执行以下命令。仅在首次配置时，从模板创建 `server/.env` 并填写本机连接信息及凭据。

```bash
cd server
npm install
test -f .env || install -m 600 .env.example .env
```

| 配置 | 单机用途 |
| --- | --- |
| `API_HOST` 和 `PORT` | 默认监听 `127.0.0.1:3000`，由同机 Nginx 转发 |
| `DB_HOST`、`DB_PORT` 和 `REDIS_URL` | API、Worker 和迁移使用本机数据库，两个进程连接相同 Redis 库 |
| `S3_ENDPOINT` | 内部读写默认走 `http://127.0.0.1:9000`，如设置 `S3_INTERNAL_ENDPOINT` 则优先使用该值 |
| `S3_PUBLIC_URL` | 签发小程序用的文件地址，生产值为 `https://files.xiwei1993.xyz` |
| `PUBLIC_BASE_URL` | 微信拉取审核文件时使用的 API 地址，生产值为 `https://api.xiwei1993.xyz` |
| `WORKER_ROLES` | 使用 `document,video`，缺省或留空也会处理两类任务。每类任务并发数为 1 |

在本机创建数据库和私有存储桶后，执行迁移并启动 API。

```bash
npm run migrate
npm start
```

另开终端，在同一个 `server/` 目录运行转换进程。

```bash
npm run worker
```

## 生产启动与检查

生产环境完成迁移后，在 `server/` 执行以下命令。PM2 管理两个进程，避免与手动启动的进程重复运行。

```bash
pm2 startOrReload ecosystem.config.js --update-env
curl http://127.0.0.1:3000/health
npm run check:backend
```

`/health` 只检查 HTTP 响应。单机自检还会验证内部连接是否使用回环地址、MySQL 表和本机存储桶是否可访问、Redis 是否响应，以及两个队列是否启用并有本机消费者。服务检查失败时退出码为 1。转换程序的可用性单独显示警告。处理完警告后，用实际文件验证上传、转换与下载。

## 主要接口

- `GET /health`：健康检查。
- `GET /api/rates/latest`：获取 Frankfurter 实时参考汇率，后端会缓存后返回小程序使用。
- `POST /api/auth/login`：微信 code 登录，返回 JWT。
- `GET /api/user/profile`：获取用户信息，需要 `Authorization: Bearer <token>`。
- `GET /api/user/history` 返回当前用户最近 10 条记录。可下载记录提供鉴权入口 `downloadUrl` 和实际输出格式 `outputFormat`。
- `GET /api/user/history/:id/download` 在所属用户登录后返回短期签名和文件名，下载窗口为 24 小时。缺失或过期的文件返回 410。
- `POST /api/convert/check-image`：上传图片并调用微信内容安全接口审核，文件字段名为 `file`。
- `GET /api/convert/audit-media/:filename`：供微信内容安全接口拉取待检测多媒体文件，必须带签名 `token`。
- `POST /api/convert/upload-url` 和 `POST /api/convert/create-job` 用于文档、PDF 直传和创建任务。PDF 转 DOCX 时，`wordMode` 可传 `layout`（默认，整页图片）或 `text`（可编辑文字）。PDF 转 PNG 或 JPG 时，多页结果为 ZIP，客户端应读取任务结果中的 `fileName` 判断实际格式。
- `POST /api/convert/multipart-init`、`multipart-part-url` 和 `multipart-complete` 用于分片直传。
- `POST /api/convert/upload`：上传文件并创建转换任务，文件字段名为 `file`。
- `POST /api/convert/upload-chunk`：上传分片。
- `POST /api/convert/upload-merge`：合并分片并创建转换任务。
- `GET /api/convert/status/:taskId`：查询任务状态和进度。
- `GET /api/convert/download/:taskId`：下载转换结果。
