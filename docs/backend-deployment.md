# ConvertDuck 后端部署教程

本文档用于把 ConvertDuck 后端部署到「集中主服务 + 多转换节点」架构。

当前生产域名：

```text
API:   https://api.xiwei1993.xyz
文件:  https://files.xiwei1993.xyz
```

目标链路：

```text
微信小程序
  -> https://api.xiwei1993.xyz
  -> 主机器 Nginx 负载均衡
  -> 主机器/从机器 API:3000
  -> Redis 双队列 convert:document / convert:video
  -> 从机器 Worker
  -> MinIO/S3 读写源文件和结果文件
```

主机器仍是单点，承载 Nginx、MySQL、Redis、MinIO 和低权重 API。多台从机器承载 API 和转换 Worker，用于提升转换吞吐，不等于高可用集群。

## 1. 机器角色

| 机器 | Tailscale IP 示例 | 服务 |
| --- | --- | --- |
| 主机器 | `100.118.156.1` | Nginx、API、MySQL、Redis、MinIO |
| 从机器 1 | `100.118.156.2` | API、Worker(document,video) |
| 从机器 2 | `100.118.156.3` | API、Worker(document,video) |
| 从机器 3 | `100.118.156.4` | API、Worker(document,video) |

请把文档中的 `10.0.0.x` 替换成真实 Tailscale IP。

## 2. 所有机器：安装基础环境

```bash
apt update
apt upgrade -y
apt install -y curl git unzip build-essential default-mysql-client redis-tools
```

安装 Tailscale：

```bash
curl -fsSL https://tailscale.com/install.sh | sh
tailscale up
tailscale ip
```

确认机器间互通：

```bash
ping 100.118.156.1
```

安装 Node.js 20：

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs
node -v
npm -v
```

安装转换依赖：

```bash
apt install -y ffmpeg libreoffice-writer libreoffice-calc libreoffice-impress poppler-utils
# 安装中文字体包，确保 PPTX/Word 等文档转 PDF 时中文正常显示
apt install -y fonts-noto-cjk fonts-wqy-microhei fonts-wqy-zenhei
# 确保系统 locale 支持中文 UTF-8
locale-gen zh_CN.UTF-8 2>/dev/null || true
update-locale LANG=zh_CN.UTF-8 LC_ALL=zh_CN.UTF-8 2>/dev/null || true
ffmpeg -version
libreoffice --version
pdftoppm -v
# 验证中文字体是否可用
fc-list :lang=zh | head -5
```

安装 PM2：

```bash
npm install -g pm2
```

## 3. 主机器：安装 MySQL

```bash
apt install -y mysql-server
systemctl enable mysql
systemctl start mysql
```

编辑 MySQL 监听地址：

```bash
nano /etc/mysql/mysql.conf.d/mysqld.cnf
```

设置为只监听 Tailscale 地址：

```ini
bind-address = 100.118.156.1
```

重启：

```bash
systemctl restart mysql
```

创建数据库和账号：

```bash
mysql
```

```sql
CREATE DATABASE convertduck CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'convertduck'@'localhost' IDENTIFIED BY '请替换成强密码';
CREATE USER 'convertduck'@'100.118.156.%' IDENTIFIED BY '请替换成强密码';
GRANT ALL PRIVILEGES ON convertduck.* TO 'convertduck'@'localhost';
GRANT ALL PRIVILEGES ON convertduck.* TO 'convertduck'@'100.118.156.%';
FLUSH PRIVILEGES;
EXIT;
```

验证：

```bash
mysql -h 100.118.156.1 -u convertduck -p -e "SELECT 1"
```

## 4. 主机器：安装 Redis

```bash
apt install -y redis-server
systemctl enable redis-server
```

编辑配置：

```bash
nano /etc/redis/redis.conf
```

设置：

```conf
bind 100.118.156.1
requirepass 请替换成强密码
protected-mode yes
```

重启并验证：

```bash
systemctl restart redis-server
redis-cli -h 100.118.156.1 -a 请替换成强密码 ping
```

正常返回 `PONG`。

## 5. 主机器：部署 MinIO

安装 Docker：

```bash
apt install -y docker.io
systemctl enable docker
systemctl start docker
docker version
```

启动 MinIO：

```bash
mkdir -p /opt/minio/data

docker run -d \
  --name minio \
  --restart unless-stopped \
  -p 100.118.156.1:9000:9000 \
  -p 127.0.0.1:9001:9001 \
  -v /opt/minio/data:/data \
  -e MINIO_ROOT_USER=convertduck \
  -e MINIO_ROOT_PASSWORD=请替换成强密码 \
  minio/minio server /data --console-address ":9001"
```

MinIO API 只绑定 Tailscale 地址，控制台只绑定本机。不要把 `9000`、`9001` 直接暴露到公网。

安装 `mc` 并创建私有 bucket：

```bash
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64) MC_ARCH="linux-amd64" ;;
  aarch64|arm64) MC_ARCH="linux-arm64" ;;
  *) echo "Unsupported architecture: $ARCH" && exit 1 ;;
esac
curl -fsSL "https://dl.min.io/client/mc/release/${MC_ARCH}/mc" -o /usr/local/bin/mc
chmod +x /usr/local/bin/mc
mc --version

mc alias set local http://100.118.156.1:9000 convertduck 请替换成强密码
mc mb local/convertduck
```

设置 1 天生命周期清理：

```bash
nano /tmp/convertduck-lifecycle.json
```

写入：

```json
{
  "Rules": [{
    "ID": "expire-after-24h",
    "Status": "Enabled",
    "Expiration": { "Days": 1 }
  }]
}
```

导入规则：

```bash
mc ilm import local/convertduck < /tmp/convertduck-lifecycle.json
```

## 6. 主机器：配置 Nginx 和 HTTPS

### 6.1 准备 DNS 和端口

在域名 DNS 控制台添加两条记录，指向主机器公网 IP：

| 类型 | 主机记录 | 记录值 |
| --- | --- | --- |
| A | `api` | 主机器公网 IP |
| A | `files` | 主机器公网 IP |

等待 DNS 生效后，在本地或服务器上检查：

```bash
dig +short api.xiwei1993.xyz
dig +short files.xiwei1993.xyz
```

云服务器安全组和主机器防火墙只需要开放公网 `80`、`443`：

```bash
ufw allow 80/tcp
ufw allow 443/tcp
ufw reload
```

### 6.2 安装 Nginx 和 Certbot

安装 Nginx：

```bash
apt install -y nginx
systemctl enable nginx
systemctl start nginx
```

安装 Certbot。官方推荐通过 snap 安装：

```bash
apt install -y snapd
snap install core
snap refresh core
apt remove -y certbot python3-certbot-nginx || true
snap install --classic certbot
ln -sf /snap/bin/certbot /usr/local/bin/certbot
certbot --version
```

### 6.3 写入临时 HTTP 配置

先写一个只监听 `80` 的临时站点，让 Certbot 能通过 Nginx 完成 HTTP-01 校验：

```bash
nano /etc/nginx/sites-available/convertduck
```

写入：

```nginx
upstream convertduck_api {
    server 127.0.0.1:3000 weight=1;
    server 100.118.156.2:3000 weight=3 max_fails=3 fail_timeout=30s;
    server 100.118.156.3:3000 weight=3 max_fails=3 fail_timeout=30s;
    server 100.118.156.4:3000 weight=3 max_fails=3 fail_timeout=30s;
}

server {
    listen 80;
    server_name api.xiwei1993.xyz;

    location / {
        proxy_pass http://convertduck_api;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

server {
    listen 80;
    server_name files.xiwei1993.xyz;

    location / {
        proxy_pass http://100.118.156.1:9000;
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

启用站点：

```bash
ln -sf /etc/nginx/sites-available/convertduck /etc/nginx/sites-enabled/convertduck
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx
```

如果 `nginx -t` 失败，先按错误提示修正配置，不要继续签证书。

### 6.4 用 Let’s Encrypt 签发证书

使用 `certonly --nginx` 只签发证书，不让 Certbot 自动改写负载均衡配置：

```bash
certbot certonly --nginx \
  --cert-name api.xiwei1993.xyz \
  -d api.xiwei1993.xyz

certbot certonly --nginx \
  --cert-name files.xiwei1993.xyz \
  -d files.xiwei1993.xyz
```

按提示输入邮箱、同意服务条款。成功后证书路径应为：

```text
/etc/letsencrypt/live/api.xiwei1993.xyz/fullchain.pem
/etc/letsencrypt/live/api.xiwei1993.xyz/privkey.pem
/etc/letsencrypt/live/files.xiwei1993.xyz/fullchain.pem
/etc/letsencrypt/live/files.xiwei1993.xyz/privkey.pem
```

如果你使用云厂商证书，可以跳过 Certbot，把证书和私钥上传到服务器，例如：

```text
/etc/nginx/ssl/api/fullchain.pem
/etc/nginx/ssl/api/privkey.pem
/etc/nginx/ssl/files/fullchain.pem
/etc/nginx/ssl/files/privkey.pem
```

然后在最终配置里替换 `ssl_certificate` 和 `ssl_certificate_key` 路径。

### 6.5 写入最终 HTTPS 配置

重新编辑站点：

```bash
nano /etc/nginx/sites-available/convertduck
```

替换为：

```nginx
upstream convertduck_api {
    server 127.0.0.1:3000 weight=1;
    server 100.118.156.2:3000 weight=3 max_fails=3 fail_timeout=30s;
    server 100.118.156.3:3000 weight=3 max_fails=3 fail_timeout=30s;
    server 100.118.156.4:3000 weight=3 max_fails=3 fail_timeout=30s;
}

server {
    listen 80;
    server_name api.xiwei1993.xyz;
    return 301 https://$host$request_uri;
}

server {
    listen 80;
    server_name files.xiwei1993.xyz;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name api.xiwei1993.xyz;

    ssl_certificate     /etc/letsencrypt/live/api.xiwei1993.xyz/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.xiwei1993.xyz/privkey.pem;

    client_max_body_size 10m;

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
}

server {
    listen 443 ssl http2;
    server_name files.xiwei1993.xyz;

    ssl_certificate     /etc/letsencrypt/live/files.xiwei1993.xyz/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/files.xiwei1993.xyz/privkey.pem;

    client_max_body_size 60m;

    location / {
        proxy_pass http://100.118.156.1:9000;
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

检查并重载：

```bash
nginx -t
systemctl reload nginx
```

### 6.6 验证 HTTPS 和自动续期

此时 `files` 域名应该能访问 MinIO 健康检查：

```bash
curl https://files.xiwei1993.xyz/minio/health/live
```

API 服务在后续 PM2 启动后再验证：

```bash
curl https://api.xiwei1993.xyz/health
```

测试 Let’s Encrypt 自动续期：

```bash
certbot renew --dry-run
systemctl list-timers | grep -i certbot
```

如果使用云厂商证书，请在证书到期前手动替换证书文件，然后执行：

```bash
nginx -t
systemctl reload nginx
```

## 7. 所有机器：拉取代码并安装依赖

```bash
mkdir -p /opt/convertduck
cd /opt/convertduck
git clone https://github.com/xiwei26/ConvertDuck.git .
cd server
npm install
```

如果已经部署过：

```bash
cd /opt/convertduck
git pull --tags
cd server
npm install
```

## 8. 主机器：配置 `.env`

```bash
cd /opt/convertduck/server
nano .env
```

示例：

```env
NODE_ENV=production
PORT=3000

DB_HOST=100.118.156.1
DB_USER=convertduck
DB_PASSWORD=请替换成数据库密码
DB_NAME=convertduck

REDIS_URL=redis://:请替换成Redis密码@100.118.156.1:6379

JWT_SECRET=请替换成至少32位随机字符串
WX_APPID=你的小程序AppID
WX_SECRET=你的小程序AppSecret
WECHAT_VIDEO_MEDIA_TYPE=2

S3_ENDPOINT=http://100.118.156.1:9000
S3_ACCESS_KEY=convertduck
S3_SECRET_KEY=请替换成MinIO密码
S3_BUCKET=convertduck
S3_REGION=us-east-1
S3_PUBLIC_URL=https://files.xiwei1993.xyz

WORKER_ROLES=
PUBLIC_BASE_URL=https://api.xiwei1993.xyz
```

主机器默认不跑常规 Worker，避免和 MySQL/Redis/MinIO 抢资源。`WORKER_ROLES=` 留空即可。

执行数据库迁移，只在主机器执行：

```bash
npm run migrate
```

## 9. 从机器：配置 `.env`

每台从机器：

```bash
cd /opt/convertduck/server
nano .env
```

示例：

```env
NODE_ENV=production
PORT=3000

DB_HOST=100.118.156.1
DB_USER=convertduck
DB_PASSWORD=请替换成数据库密码
DB_NAME=convertduck

REDIS_URL=redis://:请替换成Redis密码@100.118.156.1:6379

JWT_SECRET=必须和主机器相同
WX_APPID=你的小程序AppID
WX_SECRET=你的小程序AppSecret
WECHAT_VIDEO_MEDIA_TYPE=2

S3_ENDPOINT=http://100.118.156.1:9000
S3_ACCESS_KEY=convertduck
S3_SECRET_KEY=请替换成MinIO密码
S3_BUCKET=convertduck
S3_REGION=us-east-1
S3_PUBLIC_URL=https://files.xiwei1993.xyz

WORKER_ROLES=document,video
PUBLIC_BASE_URL=https://api.xiwei1993.xyz
```

从机器不执行 `npm run migrate`。

如果某台机器只处理文档：

```env
WORKER_ROLES=document
```

如果某台机器只处理视频：

```env
WORKER_ROLES=video
```

## 10. 启动服务

主机器：

```bash
cd /opt/convertduck/server
pm2 start src/app.js --name convertduck-api
pm2 save
pm2 startup systemd
```

从机器：

```bash
cd /opt/convertduck/server
pm2 start src/app.js --name convertduck-api
pm2 start src/workers/convertWorker.js --name convertduck-worker
pm2 save
pm2 startup systemd
```

查看状态：

```bash
pm2 status
pm2 logs convertduck-api --lines 50
pm2 logs convertduck-worker --lines 50
```

## 11. 防火墙和安全组

公网只开放主机器：

- TCP `80`
- TCP `443`

MySQL、Redis、MinIO、从机器 API 都应只通过 Tailscale 内网访问。

UFW 示例：

```bash
ufw allow 80/tcp
ufw allow 443/tcp
ufw reload
```

从机器不需要向公网开放 `3000`。如果 UFW 拦截 Tailscale 流量，请允许 `tailscale0` 入站，或按实际系统策略放通主机器到从机器 `3000`。

## 12. 微信小程序合法域名

当前前端实现中：

- API 请求通过 `wx.request` 访问 `api.xiwei1993.xyz`
- 图片安全检查通过 `wx.uploadFile` 上传到 `api.xiwei1993.xyz`
- S3/MinIO 直传通过 `wx.request` 的 `PUT` 请求访问 `files.xiwei1993.xyz`
- 文件保存通过 `wx.downloadFile` 下载 `files.xiwei1993.xyz`

微信公众平台需要配置：

| 类型 | 域名 |
| --- | --- |
| request 合法域名 | `https://api.xiwei1993.xyz` |
| request 合法域名 | `https://files.xiwei1993.xyz` |
| uploadFile 合法域名 | `https://api.xiwei1993.xyz` |
| downloadFile 合法域名 | `https://files.xiwei1993.xyz` |

本地调试时可以临时勾选“不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书”，但不得作为线上方案。

## 13. 验证

主机器：

```bash
curl http://127.0.0.1:3000/health
curl https://api.xiwei1993.xyz/health
curl https://files.xiwei1993.xyz/minio/health/live
```

从机器：

```bash
curl http://127.0.0.1:3000/health
mysql -h 100.118.156.1 -u convertduck -p -e "SELECT 1"
redis-cli -h 100.118.156.1 -a 请替换成Redis密码 ping
curl http://100.118.156.1:9000/minio/health/live
```

端到端验证：

1. 小程序选择文档并提交转换。
2. MinIO bucket 中出现 `uploads/<userId>/...` 源文件。
3. 从机器 Worker 日志显示消费 `convert:document` 或 `convert:video` 队列。
4. 转换完成后 MinIO bucket 中出现 `outputs/<userId>/...` 结果文件。
5. 小程序结果页保存文件成功。

## 14. 更新代码

主机器：

```bash
cd /opt/convertduck
git pull --tags
cd server
npm install
npm run migrate
pm2 restart convertduck-api
```

从机器：

```bash
cd /opt/convertduck
git pull --tags
cd server
npm install
pm2 restart convertduck-api
pm2 restart convertduck-worker
```

推荐用 Git tag 标记生产版本，确保所有机器代码一致。

## 15. 常用运维命令

```bash
pm2 status
pm2 logs convertduck-api
pm2 logs convertduck-worker
pm2 restart convertduck-api
pm2 restart convertduck-worker
pm2 restart all
```

检查队列堆积可以临时在服务器上写脚本读取 Bull 队列：

```javascript
require('dotenv').config();
const Queue = require('bull');
const redisUrl = process.env.REDIS_URL;
const documentQueue = new Queue('convert:document', redisUrl);
const videoQueue = new Queue('convert:video', redisUrl);

Promise.all([
  documentQueue.getWaitingCount(),
  documentQueue.getActiveCount(),
  videoQueue.getWaitingCount(),
  videoQueue.getActiveCount()
]).then(console.log).finally(() => process.exit(0));
```

## 16. 常见问题

### API 访问不到

```bash
pm2 status
pm2 logs convertduck-api
ss -lntp | grep 3000
nginx -t
systemctl status nginx
```

如果 `curl http://127.0.0.1:3000/health` 成功但 HTTPS 不通，通常是 Nginx、证书、DNS 或安全组问题。

### Worker 不消费任务

检查：

```bash
cat /opt/convertduck/server/.env | grep WORKER_ROLES
pm2 logs convertduck-worker
redis-cli -h 100.118.156.1 -a 请替换成Redis密码 ping
```

`WORKER_ROLES` 必须包含 `document`、`video` 或二者。主机器如果留空，Worker 即使启动也不会消费队列。

### upload-url 返回 401

`POST /api/convert/upload-url` 返回 401 表示登录 token 无效或缺失。多 API 节点负载均衡时，最常见原因是各机器 `.env` 的 `JWT_SECRET` 不一致。

检查每台 API 机器：

```bash
grep '^JWT_SECRET=' /opt/convertduck/server/.env
pm2 restart convertduck-api
```

所有主机器、从机器的 `JWT_SECRET` 必须完全相同。改完后，在小程序开发者工具里清理缓存或退出登录后重新登录，再重新发起转换。

如果 `JWT_SECRET` 一致，继续检查小程序本地是否有 token：

```javascript
wx.getStorageSync("token")
```

为空时需要重新登录。

### MinIO 上传或下载失败

检查：

```bash
curl http://100.118.156.1:9000/minio/health/live
curl https://files.xiwei1993.xyz/minio/health/live
mc ls local/convertduck
```

常见原因：

- `S3_ENDPOINT` 写错，应为 API/Worker 可访问的内网地址。
- `S3_PUBLIC_URL` 写错，应为小程序可访问的 HTTPS 域名。
- Nginx `client_max_body_size` 太小。
- 微信公众平台没有把 `files.xiwei1993.xyz` 配到 request/downloadFile 合法域名。

如果小程序报 `SignatureDoesNotMatch`，按下面顺序查：

```bash
# 每台 API 机器都要执行，确认代码版本一致
cd /opt/convertduck
git rev-parse --short HEAD

# 每台 API 机器都要执行，只比较输出，不要把真实密钥贴到公开渠道
cd /opt/convertduck/server
node -e "require('dotenv').config(); const crypto=require('crypto'); for (const k of ['S3_ENDPOINT','S3_PUBLIC_URL','S3_BUCKET','S3_ACCESS_KEY','S3_SECRET_KEY']) { const v=process.env[k]||''; console.log(k, k.includes('SECRET') ? crypto.createHash('sha256').update(v).digest('hex').slice(0,12) : v); }"

# 主机器 Nginx 必须把 files 域名原样透传给 MinIO
sudo nginx -T | grep -A20 'server_name files.xiwei1993.xyz'
```

`S3_PUBLIC_URL` 必须是 `https://files.xiwei1993.xyz`，所有 API 节点的 `S3_ACCESS_KEY`、`S3_SECRET_KEY`、`S3_BUCKET` 必须完全一致。`files.xiwei1993.xyz` 的 Nginx 配置必须包含 `proxy_set_header Host $http_host;`，否则 MinIO 看到的 Host 和后端签名时的 Host 不一致，会返回 `SignatureDoesNotMatch`。

### multipart-init 返回 500

`POST /api/convert/multipart-init` 会直接调用 MinIO 初始化分片上传。最常见原因是 bucket 还没创建，尤其是 `mc` 客户端曾经因为架构不匹配执行失败时。

先看 API 日志：

```bash
pm2 logs convertduck-api --lines 100
```

如果看到 `NoSuchBucket`、`The specified bucket does not exist` 或类似 MinIO/S3 错误，在主机器重新配置 `mc` 并创建 bucket：

```bash
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64) MC_ARCH="linux-amd64" ;;
  aarch64|arm64) MC_ARCH="linux-arm64" ;;
  *) echo "Unsupported architecture: $ARCH" && exit 1 ;;
esac

curl -fsSL "https://dl.min.io/client/mc/release/${MC_ARCH}/mc" -o /tmp/mc
chmod +x /tmp/mc
install -m 0755 /tmp/mc /usr/local/bin/mc

mc alias set local http://100.118.156.1:9000 convertduck 请替换成MinIO密码
mc mb --ignore-existing local/convertduck
mc ls local
```

如果日志是连接失败，检查每台 API 机器的 `.env`：

```bash
grep -E 'S3_ENDPOINT|S3_ACCESS_KEY|S3_BUCKET|S3_PUBLIC_URL' /opt/convertduck/server/.env
curl -sS -o /dev/null -w 'minio HTTP %{http_code}\n' http://100.118.156.1:9000/minio/health/live
```

修复后重启 API：

```bash
pm2 restart convertduck-api
```

### 文档转换失败

```bash
libreoffice --version
pdftoppm -v
pm2 logs convertduck-worker
```

常见原因：

- 未安装 `libreoffice-writer`、`libreoffice-calc`、`libreoffice-impress`
- 未安装 `poppler-utils`
- 文档太大或转换超时
- 中文字体缺失导致中文显示为方块或乱码

#### 中文显示为方块/乱码

如果 PPTX、Word 等文档转 PDF 后中文变成方块，通常是服务器缺少中文字体。

1. 安装中文字体：

```bash
apt install -y fonts-noto-cjk fonts-wqy-microhei fonts-wqy-zenhei
# 刷新字体缓存
fc-cache -fv
# 验证中文字体是否已安装
fc-list :lang=zh | head -5
```

2. 确认 locale 支持中文：

```bash
locale -a | grep zh_CN
locale-gen zh_CN.UTF-8
update-locale LANG=zh_CN.UTF-8
```

3. 重启 Worker 使环境变量生效：

```bash
pm2 restart convertduck-worker
```

转换引擎已在 `spawn` 时设置 `LANG=zh_CN.UTF-8` 和 `LC_ALL=zh_CN.UTF-8`，确保中文字体正确渲染。

### 视频转 GIF 失败

```bash
ffmpeg -version
pm2 logs convertduck-worker
```

视频转换依赖 FFmpeg，CPU 较弱时建议先用短视频测试。

### 文件很快过期

MinIO 生命周期规则会清理 1 天前的对象。小程序结果页保存时会向 API 获取新的短期预签名下载 URL，因此短期 URL 过期不影响用户重新点击保存；对象被生命周期清理后才会真正不可下载。

## 17. 上线前检查

- `https://api.xiwei1993.xyz/health` 正常。
- `https://files.xiwei1993.xyz/minio/health/live` 正常。
- 主机器已执行 `npm run migrate`。
- 所有机器 `.env` 的 `JWT_SECRET`、微信配置、S3 配置一致。
- 从机器能访问主机器 MySQL、Redis、MinIO。
- 微信公众平台已配置 request、uploadFile、downloadFile 合法域名。
- `.env`、数据库密码、JWT 密钥、MinIO 密钥没有提交到 Git。
