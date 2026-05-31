# ConvertDuck 后端部署教程

这份教程用于把 `server/` 后端部署到一台全新的 Linux 云服务器上。当前正式 API 域名是：

```text
https://api.xiwei1993.xyz
```

推荐生产访问链路：

```text
微信小程序 -> https://api.xiwei1993.xyz -> Nginx / HTTPS 反向代理 -> http://127.0.0.1:3000 -> ConvertDuck API
```

正式发布微信小程序前，必须保证 HTTPS 证书有效，并在微信公众平台配置 request/uploadFile/downloadFile 合法域名。

## 1. 准备服务器

推荐环境：

- Ubuntu 22.04 LTS 或 Ubuntu 24.04 LTS
- 1 核 2G 起步，视频转 GIF 建议 2 核 4G 起步
- 文档转换（LibreOffice）建议 2 核 4G 起步，LibreOffice 运行时内存占用约 200-400MB
- 系统磁盘建议 40GB 起步（LibreOffice 安装约需 500MB）
- 云服务器安全组放行 TCP `80`、`443` 端口；如果需要临时联调，也可以短期开启 TCP `3000` 端口

登录服务器：

```bash
ssh root@你的服务器IP
```

更新系统：

```bash
apt update
apt upgrade -y
```

安装基础工具：

```bash
apt install -y curl git unzip build-essential
```

## 2. 安装 Node.js

安装 Node.js 20 LTS：

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs
```

确认版本：

```bash
node -v
npm -v
```

建议看到 Node.js `v20.x`。

## 3. 安装 MySQL

安装 MySQL：

```bash
apt install -y mysql-server
systemctl enable mysql
systemctl start mysql
```

进入 MySQL：

```bash
mysql
```

创建数据库和账号：

```sql
CREATE DATABASE convertduck CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'convertduck'@'localhost' IDENTIFIED BY '请换成一个强密码';
GRANT ALL PRIVILEGES ON convertduck.* TO 'convertduck'@'localhost';
FLUSH PRIVILEGES;
EXIT;
```

验证登录：

```bash
mysql -u convertduck -p convertduck
```

能进入 MySQL 后输入：

```sql
EXIT;
```

## 4. 安装 Redis

安装 Redis：

```bash
apt install -y redis-server
systemctl enable redis-server
systemctl start redis-server
```

验证 Redis：

```bash
redis-cli ping
```

返回 `PONG` 就正常。

## 5. 安装 FFmpeg

视频转 GIF 依赖 FFmpeg：

```bash
apt install -y ffmpeg
```

确认安装成功：

```bash
ffmpeg -version
```

## 5.1 安装 LibreOffice（文档转换必需）

文档转换功能（Word/Excel/PPT → PDF）依赖 LibreOffice 的 headless 模式：

```bash
apt install -y libreoffice-impress libreoffice-calc libreoffice-writer
```

确认安装成功：

```bash
libreoffice --version
```

建议看到 `LibreOffice 7.x` 或更高版本。

> **注意**：完整安装 `libreoffice` 会包含 GUI 和大量字体包，占用约 500MB 磁盘。如果服务器磁盘紧张，只安装核心组件即可（如上方的 `libreoffice-writer`、`libreoffice-calc`、`libreoffice-impress`）。

## 5.2 安装 poppler-utils（PDF 转图片必需）

PDF 转图片功能依赖 `pdftoppm` 工具，它包含在 `poppler-utils` 包中：

```bash
apt install -y poppler-utils
```

确认安装成功：

```bash
pdftoppm -v
```

> **说明**：如果服务器不需要 PDF 转图片功能，可以跳过此步。缺少 `pdftoppm` 时，PDF→PNG/JPG 转换会返回错误提示，其他功能不受影响。

## 6. 拉取项目代码

选择一个部署目录：

```bash
mkdir -p /opt/convertduck
cd /opt/convertduck
```

从 GitHub 拉取项目：

```bash
git clone 你的仓库地址 .
```

如果你是手动上传代码，也要保证服务器上的目录结构里有 `server/package.json`。

## 7. 安装后端依赖

进入后端目录：

```bash
cd /opt/convertduck/server
```

安装依赖：

```bash
npm install
```

如果安装 `sharp` 较慢，可以先重试一次。服务器网络较差时，建议换 npm 镜像源后再装。

新增的文档转换功能依赖 `pdf-parse`（PDF 文本提取备用方案）和 `adm-zip`（DOCX 生成），它们会在 `npm install` 时一并安装，无需额外操作。

> **注意**：`pdf-parse` 是 PDF→Word 文本提取的备用方案。生产环境推荐安装 `poppler-utils`（提供 `pdftotext`），文本提取效果更好。

## 8. 配置环境变量

在 `server/` 目录创建 `.env`：

```bash
nano .env
```

写入以下内容，并替换密码、JWT_SECRET、微信配置：

```env
NODE_ENV=production
PORT=3000

DB_HOST=localhost
DB_USER=convertduck
DB_PASSWORD=请换成第3步设置的数据库密码
DB_NAME=convertduck

REDIS_URL=redis://localhost:6379

JWT_SECRET=请换成一段至少32位的随机字符串
WX_APPID=你的小程序AppID
WX_SECRET=你的小程序AppSecret
```

保存后检查文件：

```bash
cat .env
```

注意：`.env` 不要提交到 GitHub。

## 9. 初始化数据库表

在 `server/` 目录执行 migration：

```bash
npm run migrate
```

如果成功，会创建用户表、转换历史表和广告记录表。

可以进入 MySQL 检查：

```bash
mysql -u convertduck -p convertduck
SHOW TABLES;
EXIT;
```

## 10. 本地启动测试

先启动 API：

```bash
npm start
```

看到类似 `http://localhost:3000` 的启动日志后，新开一个 SSH 窗口测试：

```bash
curl http://127.0.0.1:3000/health
```

应该返回：

```json
{"ok":true}
```

按 `Ctrl+C` 停掉 API。

再测试 Worker：

```bash
npm run worker
```

确认没有 Redis 或 FFmpeg 报错后，按 `Ctrl+C` 停掉 Worker。

测试文档转换依赖是否就绪：

```bash
libreoffice --version
pdftoppm -v
```

如果 LibreOffice 未安装，Worker 启动不会报错，但文档转换任务会失败并提示"LibreOffice 未安装"。

## 11. 用 PM2 常驻运行

安装 PM2：

```bash
npm install -g pm2
```

进入后端目录：

```bash
cd /opt/convertduck/server
```

启动 API 服务：

```bash
pm2 start src/app.js --name convertduck-api
```

启动转换 Worker：

```bash
pm2 start src/workers/convertWorker.js --name convertduck-worker
```

查看状态：

```bash
pm2 status
```

保存 PM2 进程列表：

```bash
pm2 save
```

设置开机自启：

```bash
pm2 startup systemd
```

命令会输出一行需要复制执行的 `sudo env ... pm2 startup ...` 命令。复制它并执行，然后再执行：

```bash
pm2 save
```

## 12. 开放服务器端口

如果服务器启用了 UFW：

```bash
ufw allow 3000/tcp
ufw reload
```

还需要在云厂商控制台安全组里放行：

- 入方向
- TCP
- 端口 `3000`
- 来源可以先用 `0.0.0.0/0` 联调，后续再收紧

## 13. 从本机访问验证

在你自己的电脑上访问：

```bash
curl http://你的服务器IP:3000/health
```

或者直接用浏览器打开：

```text
http://你的服务器IP:3000/health
```

看到 `{"ok":true}` 说明 API 已经可以公网访问。

## 14. 小程序 API 域名配置

小程序前端当前配置的正式 API 地址为：

```text
https://api.xiwei1993.xyz
```

正式版、体验版和真机预览都需要在微信公众平台配置：

- request 合法域名：`https://api.xiwei1993.xyz`
- uploadFile 合法域名：`https://api.xiwei1993.xyz`
- downloadFile 合法域名：`https://api.xiwei1993.xyz`

仅在本地临时联调 HTTP 直连时，才可以在微信开发者工具里临时勾选：

```text
详情 -> 本地设置 -> 不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书
```

这个设置只适合开发者工具联调，不得作为上线方案。

## 15. 常用运维命令

查看进程：

```bash
pm2 status
```

查看 API 日志：

```bash
pm2 logs convertduck-api
```

查看 Worker 日志：

```bash
pm2 logs convertduck-worker
```

重启 API：

```bash
pm2 restart convertduck-api
```

重启 Worker：

```bash
pm2 restart convertduck-worker
```

重启全部：

```bash
pm2 restart all
```

停止服务：

```bash
pm2 stop convertduck-api
pm2 stop convertduck-worker
```

## 16. 更新代码

进入项目目录：

```bash
cd /opt/convertduck
```

拉取最新代码：

```bash
git pull
```

更新依赖：

```bash
cd server
npm install
```

执行数据库迁移：

```bash
npm run migrate
```

重启服务：

```bash
pm2 restart convertduck-api
pm2 restart convertduck-worker
```

检查健康接口：

```bash
curl http://127.0.0.1:3000/health
```

## 17. 常见问题

### 17.1 访问不到 `http://服务器IP:3000/health`

逐项检查：

```bash
pm2 status
pm2 logs convertduck-api
ss -lntp | grep 3000
```

如果本机 `curl http://127.0.0.1:3000/health` 成功，但外网不通，通常是云服务器安全组或防火墙没有放行 `3000`。

### 17.2 `npm run migrate` 失败

检查 `.env` 里的数据库配置：

```bash
cat /opt/convertduck/server/.env
mysql -u convertduck -p convertduck
```

常见原因：

- 数据库密码写错
- 数据库 `convertduck` 没创建
- MySQL 用户没有权限

### 17.3 Worker 报 Redis 连接失败

检查 Redis：

```bash
systemctl status redis-server
redis-cli ping
```

`.env` 里的 `REDIS_URL` 默认应为：

```env
REDIS_URL=redis://localhost:6379
```

### 17.4 视频转换失败

检查 FFmpeg：

```bash
ffmpeg -version
pm2 logs convertduck-worker
```

如果服务器 CPU 太弱，视频转 GIF 可能超时。可以先用更短的视频测试。

### 17.5 文档转换失败

文档转换依赖 LibreOffice 和 poppler-utils，逐项检查：

```bash
# 检查 LibreOffice 是否安装
libreoffice --version

# 检查 poppler-utils 是否安装（PDF 转图片需要）
pdftoppm -v

# 查看 Worker 日志中的具体错误
pm2 logs convertduck-worker
```

常见原因：

- **"LibreOffice 未安装"**：需要执行 `apt install -y libreoffice-writer libreoffice-calc libreoffice-impress`
- **PDF 转图片失败**：需要执行 `apt install -y poppler-utils`
- **LibreOffice 转换超时**：文档过大或服务器 CPU 不足，Worker 超时已设为 120 秒
- **LibreOffice 并发冲突**：Worker 已限制为单任务执行，避免 LibreOffice 多实例冲突

### 17.6 上传失败或下载文件过期

后端临时文件目录在：

```text
server/tmp/uploads
server/tmp/outputs
```

服务启动时会自动创建目录。转换完成后的临时文件会被清理任务定期删除。

## 18. 正式 HTTPS 部署检查

当前正式链路应保持为：

```text
小程序 -> https://api.xiwei1993.xyz -> Nginx -> http://127.0.0.1:3000
```

上线前检查：

- `https://api.xiwei1993.xyz/health` 可以正常访问
- HTTPS 证书有效且未过期
- Nginx 正确反向代理到 `http://127.0.0.1:3000`
- 微信公众平台已配置 request/uploadFile/downloadFile 合法域名
- 生产环境关闭“不校验合法域名、TLS 版本以及 HTTPS 证书”

HTTP 直连只适合临时联调；开发者工具可临时跳过校验，但不要把 HTTP 直连当成正式发布方案。
