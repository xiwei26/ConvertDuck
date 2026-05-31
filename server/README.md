# 转转鸭后端服务

## 环境要求

- Node.js 18+
- MySQL 8+
- Redis 6+
- FFmpeg

## 安装依赖

```bash
cd server
npm install
```

## 配置环境变量

```bash
cp .env.example .env
```

按实际环境修改 `.env`：

```env
PORT=3000
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=
DB_NAME=convertduck
REDIS_URL=redis://localhost:6379
JWT_SECRET=your-jwt-secret-here
WX_APPID=your-wx-appid
WX_SECRET=your-wx-secret
```

## 创建数据库

```sql
CREATE DATABASE convertduck CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

## 运行 Migration

```bash
npm run migrate
```

## 启动服务

启动 API 服务：

```bash
npm start
```

启动转换 Worker：

```bash
npm run worker
```

## 接口说明

- `POST /api/auth/login`：微信 code 登录，返回 JWT。
- `GET /api/user/profile`：获取用户信息，需要 `Authorization: Bearer <token>`。
- `GET /api/user/history`：获取最近 10 条转换记录。
- `POST /api/convert/upload`：上传文件并创建转换任务，字段名为 `file`。
- `GET /api/convert/status/:taskId`：查询任务状态和进度。
- `GET /api/convert/download/:taskId`：下载转换结果，仅允许任务所属用户访问。
