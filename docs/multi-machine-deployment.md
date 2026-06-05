# ConvertDuck 多机部署方案（集中式主服务 + 多转换节点）

## Context

用户有四台性能相同的机器，不在同一内网。文档转换比视频转换更频繁。

**方案定位**：本方案是"集中式主服务 + 多转换节点"，提升的是**转换并发吞吐量**，不提升系统可用性（主机器仍为单点）。未来如需高可用，需对 MySQL/Redis/MinIO 做主从复制或集群化。

## 架构总览

```
微信小程序
    ↓ HTTPS
主机器 Nginx (api.xiwei1993.xyz)
    ↓ 负载均衡 (weight + health check)
  ┌─────────────────────────────────────────────┐
  │ 主机器 API:3000 (轻量，只接请求不跑 Worker)  │
  └────┬────────────────────────────────────────┘
       │
  ┌────┴─────────┬──────────────┬──────────────┐
  │ 从机器1       │ 从机器2       │ 从机器3       │
  │ API:3000     │ API:3000     │ API:3000     │
  │ Worker(doc)  │ Worker(doc)  │ Worker(doc)  │
  │ Worker(vid)  │ Worker(vid)  │ Worker(vid)  │
  └────┬─────────┴──────┬───────┴──────┬───────┘
       │                │              │
  ┌────┴────────────────┴──────────────┴───────┐
  │  Tailscale 虚拟内网 (10.0.0.x)             │
  │                                            │
  │  主机器 10.0.0.1                            │
  │    ├─ MinIO  :9000 (HTTPS files.xiwei1993.xyz) │
  │    ├─ MySQL  :3306                         │
  │    └─ Redis  :6379                         │
  └────────────────────────────────────────────┘
```

### 核心设计决策

| 决策 | 选择 | 原因 |
|------|------|------|
| 网络互联 | **Tailscale 虚拟内网** | 避免公网暴露 MySQL/Redis/MinIO；天然加密；无需维护防火墙白名单 |
| 文件存储 | **MinIO (S3 兼容)** | 跨机共享文件；预签名 URL 直传/直下，减少 API 带宽压力 |
| 上传方式 | **预签名 URL 直传 MinIO** | 小程序直接上传到 MinIO，不经 API 中转，解决分片跨机问题 |
| 下载方式 | **预签名 URL 直下 MinIO** | 302 重定向到 MinIO HTTPS 域名，需配置微信合法域名 |
| 队列分离 | **双队列** `convert:document` + `convert:video` | 避免角色过滤导致 Worker 抢到不支持的任务再失败重试 |
| 主机器 Worker | **不跑常规 Worker** | 主机器已承载 Nginx+MySQL+Redis+MinIO，避免资源争抢 |

### 角色分配

| 机器 | Tailscale IP | 角色 | 服务 |
|------|-------------|------|------|
| **主机器** | 10.0.0.1 | 入口 + 数据服务 | Nginx、API（轻量）、MySQL、Redis、MinIO |
| 从机器 1 | 10.0.0.2 | 转换节点 | API、Worker(document)、Worker(video) |
| 从机器 2 | 10.0.0.3 | 转换节点 | API、Worker(document)、Worker(video) |
| 从机器 3 | 10.0.0.4 | 转换节点 | API、Worker(document)、Worker(video) |

> 主机器也运行 API 是为了让 Nginx 的 upstream 至少有一个本地节点，但权重设低，主要流量走从机器。

---

## 实施步骤

### 第零阶段：所有机器 — 建立 Tailscale 虚拟内网

> **这是整个方案的基础**，必须最先完成。Tailscale 基于 WireGuard，免费版支持 100 台设备，零配置组网。

```bash
# 每台机器安装 Tailscale
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up

# 记录每台机器的 Tailscale IP（通常是 100.x.x.x）
tailscale ip
```

安装完成后，4 台机器互相 ping Tailscale IP 确认互通：

```bash
# 在从机器上测试
ping 10.0.0.1   # 主机器
redis-cli -h 10.0.0.1 -a 密码 ping
mysql -h 10.0.0.1 -u convertduck -p -e "SELECT 1"
curl http://10.0.0.1:9000/minio/health/live
```

> **优势**：所有后续通信走 Tailscale 虚拟内网，无需在公网开放 MySQL/Redis/MinIO 端口，无需维护防火墙规则，数据传输天然 WireGuard 加密。

---

### 第一阶段：主机器部署

#### 1.1 部署 MinIO（Docker + HTTPS）

MinIO 需要配置 HTTPS 域名 `files.xiwei1993.xyz`，因为微信小程序的 `downloadFile` 合法域名必须是 HTTPS。

```bash
mkdir -p /opt/minio/data /opt/minio/certs

# 将 MinIO 的 TLS 证书放入 certs 目录
# 证书域名：files.xiwei1993.xyz
# cp fullchain.pem /opt/minio/certs/public.crt
# cp privkey.pem /opt/minio/certs/private.key

# 启动 MinIO（监听 Tailscale IP，不暴露到公网）
docker run -d \
  --name minio \
  -p 10.0.0.1:9000:9000 \
  -p 127.0.0.1:9001:9001 \
  -v /opt/minio/data:/data \
  -v /opt/minio/certs:/root/.minio/certs \
  -e MINIO_ROOT_USER=convertduck \
  -e MINIO_ROOT_PASSWORD=请换成强密码 \
  minio/minio server /data --console-address ":9001"
```

> **关键**：`-p 10.0.0.1:9000:9000` 使 MinIO 只监听 Tailscale 虚拟内网地址，公网无法直接访问。Console (`:9001`) 只绑定 localhost，仅主机器本地可访问。

创建 bucket（必须私有，不允许公开下载）：

```bash
# 安装 mc 客户端
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64) MC_ARCH="linux-amd64" ;;
  aarch64|arm64) MC_ARCH="linux-arm64" ;;
  *) echo "Unsupported architecture: $ARCH" && exit 1 ;;
esac
curl -fsSL "https://dl.min.io/client/mc/release/${MC_ARCH}/mc" -o /usr/local/bin/mc
chmod +x /usr/local/bin/mc
mc --version

mc alias set local https://files.xiwei1993.xyz:9000 convertduck 请换成强密码
mc mb local/convertduck
# 不设置 anonymous download — bucket 必须私有
```

设置 S3 生命周期规则，自动清理 24 小时前的文件：

```bash
# 创建生命周期规则 JSON
cat > /tmp/lifecycle.json << 'EOF'
{
  "Rules": [{
    "ID": "expire-after-24h",
    "Status": "Enabled",
    "Expiration": { "Days": 1 }
  }]
}
EOF
mc ilm import local/convertduck < /tmp/lifecycle.json
```

#### 1.2 配置 MySQL（监听 Tailscale IP）

```bash
nano /etc/mysql/mysql.conf.d/mysqld.cnf
# 修改：
# bind-address = 10.0.0.1   ← 只监听 Tailscale IP，不暴露公网

systemctl restart mysql
```

```sql
-- 只允许 Tailscale 网段连接
CREATE USER 'convertduck'@'10.0.0.%' IDENTIFIED BY '请换成强密码';
GRANT ALL PRIVILEGES ON convertduck.* TO 'convertduck'@'10.0.0.%';
FLUSH PRIVILEGES;
```

> 如果 MySQL 不支持按网段授权，也可以逐个 IP 创建用户：`'convertduck'@'10.0.0.2'`、`'convertduck'@'10.0.0.3'`、`'convertduck'@'10.0.0.4'`。

#### 1.3 配置 Redis（监听 Tailscale IP + 密码认证）

```bash
nano /etc/redis/redis.conf
# 修改：
bind 10.0.0.1
requirepass 请换成强密码
# 保持 protected-mode yes

systemctl restart redis-server
```

#### 1.4 防火墙（极简）

```bash
# 公网只开放 Nginx
ufw allow 80/tcp
ufw allow 443/tcp

# Tailscale 端口（通常 41641/UDP，tailscale0 接口自动放行）
# 无需手动开放 MySQL/Redis/MinIO 端口 — Tailscale 接口流量不受 ufw 影响

ufw reload
```

#### 1.5 主机器 .env 配置

```env
NODE_ENV=production
PORT=3000

# 本地服务（主机器通过 localhost 连接）
DB_HOST=10.0.0.1
DB_USER=convertduck
DB_PASSWORD=数据库密码
DB_NAME=convertduck

REDIS_URL=redis://:Redis密码@10.0.0.1:6379

JWT_SECRET=至少32位随机字符串
WX_APPID=你的小程序AppID
WX_SECRET=你的小程序AppSecret

# MinIO 配置（内网地址）
S3_ENDPOINT=https://10.0.0.1:9000
S3_ACCESS_KEY=convertduck
S3_SECRET_KEY=MinIO密码
S3_BUCKET=convertduck
S3_REGION=us-east-1
# MinIO 公开下载域名（用于生成预签名 URL）
S3_PUBLIC_URL=https://files.xiwei1993.xyz

# 主机器不跑常规 Worker，只做备用
WORKER_ROLES=

PUBLIC_BASE_URL=https://api.xiwei1993.xyz
```

#### 1.6 主机器 Nginx 配置

```nginx
upstream convertduck_api {
    # 主机器 API（低权重，主要走从机器）
    server 127.0.0.1:3000 weight=1;
    # 从机器 API（通过 Tailscale 内网 IP，低延迟）
    server 10.0.0.2:3000 weight=3 max_fails=3 fail_timeout=30s;
    server 10.0.0.3:3000 weight=3 max_fails=3 fail_timeout=30s;
    server 10.0.0.4:3000 weight=3 max_fails=3 fail_timeout=30s;
}

server {
    listen 443 ssl http2;
    server_name api.xiwei1993.xyz;

    ssl_certificate     /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;

    client_max_body_size 60m;

    location / {
        proxy_pass http://convertduck_api;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_connect_timeout 60s;
        proxy_send_timeout 120s;
        proxy_read_timeout 120s;
    }

    location /health {
        proxy_pass http://convertduck_api/health;
    }
}

server {
    listen 443 ssl http2;
    server_name files.xiwei1993.xyz;

    ssl_certificate     /path/to/files-cert.pem;
    ssl_certificate_key /path/to/files-key.pem;

    client_max_body_size 60m;

    location / {
        proxy_pass http://10.0.0.1:9000;
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_connect_timeout 60s;
        proxy_send_timeout 300s;
        proxy_read_timeout 300s;
    }
}
```

> **注意**：Nginx 到从机器的流量走 Tailscale 内网（10.0.0.x），延迟远低于公网。
> `files.xiwei1993.xyz` 反代 MinIO 时必须保留原始 Host（`proxy_set_header Host $http_host;`），否则预签名 URL 容易出现 `SignatureDoesNotMatch`。

---

### 第二阶段：从机器部署

每台从机器执行相同步骤，`.env` 中 Tailscale IP 不同。

#### 2.1 安装基础环境

```bash
apt update && apt upgrade -y
apt install -y curl git unzip build-essential default-mysql-client redis-tools

# Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs

# FFmpeg
apt install -y ffmpeg

# LibreOffice + poppler（文档转换必需）
apt install -y libreoffice-writer libreoffice-calc libreoffice-impress poppler-utils

# PM2
npm install -g pm2
```

#### 2.2 拉取代码

```bash
mkdir -p /opt/convertduck
cd /opt/convertduck
git clone https://github.com/xiwei26/ConvertDuck.git .
cd server
npm install
```

#### 2.3 从机器 .env 配置

```env
NODE_ENV=production
PORT=3000

# 通过 Tailscale 内网连接主机器
DB_HOST=10.0.0.1
DB_USER=convertduck
DB_PASSWORD=数据库密码
DB_NAME=convertduck

REDIS_URL=redis://:Redis密码@10.0.0.1:6379

JWT_SECRET=与主机器相同的JWT_SECRET
WX_APPID=你的小程序AppID
WX_SECRET=你的小程序AppSecret

# MinIO 配置（内网地址）
S3_ENDPOINT=https://10.0.0.1:9000
S3_ACCESS_KEY=convertduck
S3_SECRET_KEY=MinIO密码
S3_BUCKET=convertduck
S3_REGION=us-east-1
S3_PUBLIC_URL=https://files.xiwei1993.xyz

# 从机器承担文档+视频转换
WORKER_ROLES=document,video

PUBLIC_BASE_URL=https://api.xiwei1993.xyz
```

#### 2.4 防火墙

```bash
# 从机器只开放 API 端口给主机器 Nginx（通过 Tailscale 访问，无需公网开放）
# 实际上 Tailscale 接口流量不受 ufw 影响，无需额外配置
ufw allow 3000/tcp
ufw reload
```

#### 2.5 启动服务

```bash
cd /opt/convertduck/server

pm2 start src/app.js --name convertduck-api
pm2 start src/workers/convertWorker.js --name convertduck-worker

pm2 save
pm2 startup systemd
```

---

### 第三阶段：微信小程序域名配置

在微信公众平台添加以下合法域名：

| 类型 | 域名 | 用途 |
|------|------|------|
| request | `https://api.xiwei1993.xyz` | API 请求 |
| uploadFile | `https://api.xiwei1993.xyz` | 上传预签名 URL 获取 |
| uploadFile | `https://files.xiwei1993.xyz` | 直传 MinIO |
| downloadFile | `https://api.xiwei1993.xyz` | 下载预签名 URL 获取 |
| downloadFile | `https://files.xiwei1993.xyz` | 直下 MinIO |

> `files.xiwei1993.xyz` 需要配置独立的 TLS 证书指向主机器 MinIO。

---

### 第四阶段：代码修改

#### 4.1 新增 `server/src/services/storage.js`

S3/MinIO 存储服务封装：

```javascript
// 核心接口
uploadFile(key, buffer)              // 上传文件到 S3
uploadLocalFile(key, localPath)      // 上传本地文件到 S3（流式，大文件友好）
downloadToFile(key, localPath)       // 从 S3 下载到本地文件（Worker 用）
getPresignedUploadUrl(key, expires)  // 生成预签名上传 URL（小程序直传用）
getPresignedDownloadUrl(key, expires)// 生成预签名下载 URL（小程序直下用）
deleteFile(key)                      // 删除文件
```

#### 4.2 修改 `server/src/config/index.js`

添加配置项：

```javascript
s3: {
  endpoint: process.env.S3_ENDPOINT || 'http://localhost:9000',
  accessKey: process.env.S3_ACCESS_KEY || '',
  secretKey: process.env.S3_SECRET_KEY || '',
  bucket: process.env.S3_BUCKET || 'convertduck',
  region: process.env.S3_REGION || 'us-east-1',
  publicUrl: process.env.S3_PUBLIC_URL || process.env.S3_ENDPOINT || 'http://localhost:9000'
},
workerRoles: (process.env.WORKER_ROLES || 'video,document').split(',').filter(Boolean)
```

#### 4.3 修改 `server/src/controllers/convert.js` — 上传改造

**核心变更：上传改为预签名 URL 直传 MinIO**

新增接口 `POST /api/convert/upload-url`：
1. 小程序请求此接口，传入文件类型、大小等信息
2. 后端生成 S3 key（`uploads/{uuid}.{ext}`），返回预签名上传 URL
3. 小程序直接 `wx.uploadFile` 到预签名 URL（目标域名 `files.xiwei1993.xyz`）
4. 上传完成后，小程序调用 `POST /api/convert/create-job`，传入 S3 key 和转换参数
5. 后端创建 Bull 任务，`job.data.file.s3Key` 替代 `job.data.file.path`

**分片上传改造**：
- 新增 `POST /api/convert/multipart-init` — 初始化 S3 multipart upload，返回 uploadId
- 新增 `POST /api/convert/multipart-part-url` — 为每个分片生成预签名上传 URL
- 新增 `POST /api/convert/multipart-complete` — 完成合并，通知 S3 合并分片
- 小程序逐片直传 MinIO，不再依赖任意 API 节点的本地磁盘

**下载改造**：
- `download` 接口生成 S3 预签名下载 URL（5 分钟有效），返回 302 重定向
- 预签名 URL 的域名是 `files.xiwei1993.xyz`（HTTPS）
- `job.returnvalue` 存储 `{ s3Key, fileName }` 而非 `{ outputPath, fileName }`

#### 4.4 修改 `server/src/workers/convertWorker.js` — 双队列 + S3 同步

**队列分离**：

```javascript
const documentQueue = new Queue('convert:document', config.redisUrl, { ... });
const videoQueue = new Queue('convert:video', config.redisUrl, { ... });

// 根据 WORKER_ROLES 决定处理哪些队列
if (roles.includes('document')) {
  documentQueue.process(concurrency, handler);
}
if (roles.includes('video')) {
  videoQueue.process(concurrency, handler);
}
```

**Worker 处理流程**：

```
1. 从 S3 下载源文件到本地临时目录 (storage.downloadToFile)
2. 执行转换 (converter.videoToGif / converter.convertDocument)
3. 上传结果到 S3 (storage.uploadLocalFile)
4. 清理本地临时文件（源文件 + 结果文件）
5. 返回 { s3Key, fileName }
```

**超时调整**：Worker job timeout 从 120s 提升到 180s（含 S3 下载/上传耗时）。

#### 4.5 修改 `server/src/app.js`

- 移除 cron 清理任务（S3 生命周期规则管理过期，本地临时文件由 Worker 即时清理）

#### 4.6 修改 `server/src/routes/convert.js`

新增路由：

```javascript
router.post('/upload-url', auth, express.json(), convertController.getUploadUrl);
router.post('/create-job', auth, express.json(), convertController.createJob);
router.post('/multipart-init', auth, express.json(), convertController.multipartInit);
router.post('/multipart-part-url', auth, express.json(), convertController.multipartPartUrl);
router.post('/multipart-complete', auth, express.json(), convertController.multipartComplete);
```

保留原有 `/upload` 接口作为兼容降级（单文件直接上传，小文件场景）。

#### 4.7 修改前端小程序

**`utils/request.js`** — 新增 MinIO 域名常量：

```javascript
const STORAGE_URL = "https://files.xiwei1993.xyz";
```

**`pages/convert-video/convert-video.js`** — 上传改为预签名直传：
1. 请求 `/api/convert/upload-url` 获取预签名 URL
2. `wx.uploadFile` 直传 MinIO
3. 请求 `/api/convert/create-job` 创建任务

**`pages/convert-document/convert-document.js`** — 同上，分片上传改为 S3 multipart：
1. 请求 `/api/convert/multipart-init`
2. 逐片请求 `/api/convert/multipart-part-url`，直传 MinIO
3. 请求 `/api/convert/multipart-complete`

**`pages/result/result.js`** — 下载改为预签名直下：
1. 请求 `/api/convert/download/{taskId}` 获取 302 重定向
2. `wx.downloadFile` 从 `files.xiwei1993.xyz` 下载

#### 4.8 更新 `server/package.json`

```json
"@aws-sdk/client-s3": "^3.700.0",
"@aws-sdk/s3-request-presigner": "^3.700.0"
```

---

## 文件修改清单

| 文件 | 操作 | 说明 |
|------|------|------|
| `server/src/services/storage.js` | **新增** | S3/MinIO 存储服务封装 |
| `server/src/config/index.js` | 修改 | 添加 s3、workerRoles 配置 |
| `server/.env.example` | 修改 | 添加 S3 + Tailscale 相关环境变量 |
| `server/package.json` | 修改 | 添加 AWS SDK 依赖 |
| `server/src/controllers/convert.js` | 修改 | 预签名上传/下载、S3 multipart、双队列投递 |
| `server/src/routes/convert.js` | 修改 | 新增 upload-url、create-job、multipart 系列路由 |
| `server/src/workers/convertWorker.js` | 修改 | 双队列、S3 文件同步、超时调整 |
| `server/src/app.js` | 修改 | 移除 cron |
| `utils/request.js` | 修改 | 新增 STORAGE_URL 常量 |
| `pages/convert-video/convert-video.js` | 修改 | 预签名直传 MinIO |
| `pages/convert-document/convert-document.js` | 修改 | S3 multipart 直传 |
| `pages/result/result.js` | 修改 | 预签名 URL 下载 |

---

## 运维手册

### 代码更新（4 台机器滚动升级）

```bash
# 1. 主机器：拉取代码 + 数据库迁移（只有主机器执行 migrate）
cd /opt/convertduck && git pull --tags
cd server && npm install && npm run migrate
pm2 restart all

# 2. 每台从机器：拉取代码 + 重启（不执行 migrate）
cd /opt/convertduck && git pull --tags
cd server && npm install
pm2 restart all
```

> 建议用 Git tag 标记发布版本，确保 4 台机器代码一致。

### PM2 ecosystem 配置（可选，简化启动）

```javascript
// ecosystem.config.js
module.exports = {
  apps: [
    {
      name: 'convertduck-api',
      script: 'src/app.js',
      env: { NODE_ENV: 'production' }
    },
    {
      name: 'convertduck-worker',
      script: 'src/workers/convertWorker.js',
      env: { NODE_ENV: 'production' }
    }
  ]
};
```

### 监控要点

| 指标 | 监控方式 | 告警阈值 |
|------|---------|---------|
| Bull 队列长度 | `convert:document` / `convert:video` 的 `getWaitingCount()` | > 20 |
| Worker 失败率 | `getFailedCount()` | > 5/小时 |
| Worker 存活 | PM2 进程状态 | 非 online |
| MinIO 磁盘 | `mc admin info` | 使用率 > 80% |
| MySQL 连接数 | `SHOW PROCESSLIST` | > 50 |
| 主机器 CPU/内存 | 系统监控 | CPU > 80% 持续 5 分钟 |
| Tailscale 连通性 | 从机器 ping 主机器 Tailscale IP | 不可达 |

---

## 验证步骤

### 1. 网络验证

```bash
# 每台从机器
ping 10.0.0.1                                    # Tailscale 互通
redis-cli -h 10.0.0.1 -a 密码 ping               # Redis 可达
mysql -h 10.0.0.1 -u convertduck -p -e "SELECT 1" # MySQL 可达
curl -k https://10.0.0.1:9000/minio/health/live   # MinIO 可达
```

### 2. 服务验证

```bash
# 主机器
curl http://localhost:3000/health                  # API 正常
curl https://files.xiwei1993.xyz:9000/minio/health/live  # MinIO HTTPS 正常

# 从机器
curl http://localhost:3000/health                  # API 正常
pm2 logs convertduck-worker --lines 5             # Worker 启动无报错
```

### 3. 端到端测试

- 小程序上传文档 → 验证文件直传到 MinIO（查看 MinIO Console）
- 转换完成 → 验证结果文件在 MinIO
- 下载 → 验证预签名 URL 有效且域名是 `files.xiwei1993.xyz`
- 查看从机器 Worker 日志 → 确认任务被正确消费
- 停掉一台从机器 → 验证其他机器继续处理

### 4. 负载均衡验证

```bash
# 多次请求，观察 Nginx 日志
for i in $(seq 1 12); do curl -s https://api.xiwei1993.xyz/health; done
# 检查 Nginx access log，确认请求分发到 10.0.0.2/3/4
```

---

## 已知限制与未来改进

| 限制 | 影响 | 改进方向 |
|------|------|---------|
| 主机器单点故障 | 主机器宕机则全系统不可用 | MySQL 主从复制、Redis Sentinel、MinIO 多节点集群 |
| 主机器资源争抢 | 高并发下 MySQL/MinIO I/O 竞争 | 独立数据库/存储服务器 |
| 无自动扩缩容 | 需手动添加从机器 | Ansible/Terraform 自动化 |
| 日志分散 | 排查问题需登 4 台机器 | 集中式日志（ELK / Loki） |
| 无监控告警 | 依赖人工巡检 | Prometheus + Grafana |
