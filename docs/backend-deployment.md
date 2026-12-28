# ConvertDuck 单机后端部署

一台 Ubuntu 服务器运行 Nginx、Node.js API、转换 Worker、MySQL、Redis 和 MinIO。两个 HTTPS 域名都解析到这台机器。API 和 Worker 各运行一个进程，共用 `server/.env`。

| 入口 | 本机目标 | 用途 |
| --- | --- | --- |
| `https://api.xiwei1993.xyz` | `127.0.0.1:3000` | 登录、审核、签发上传和下载地址、创建和查询任务 |
| `https://files.xiwei1993.xyz` | `127.0.0.1:9000` | 小程序凭签名直传文件和下载结果 |
| API 和 Worker | MySQL `3306`、Redis `6379`、MinIO `9000` | 用户和历史记录、任务队列、原文件和结果文件 |

## 已有服务器原地迁移

以下按保留了原数据库、Redis 和文件卷的主机操作。若只剩原转换节点，先从备份恢复这些数据及密钥。空库和空桶无法找回原有记录或文件。全新服务器直接从第 1 节开始。

1. **留出维护时间并备份。** 记录 `git rev-parse HEAD`、`pm2 status`、原服务用户和容器配置。暂停接收新任务，等正在转换的任务结束。备份 `server/.env`、Nginx 站点、MySQL、Redis 持久化数据和 MinIO 数据卷，确认备份能恢复。保留原 JWT 密钥、微信配置、数据库名、Redis 库号和 bucket，避免丢失登录态和待处理任务。不要清空队列。
2. **准备本机转换环境。** 按第 1 节补装缺少的转换程序和中文字体。以原 PM2 用户执行 `pm2 stop convertduck-api`，如已有 Worker 也执行 `pm2 stop convertduck-worker`。在仓库根目录更新到包含单机配置的版本。按第 2 节将现有 MySQL 和 Redis 改为监听 `127.0.0.1`，验证本机账号可用。保留原有密码和持久化策略，跳过建库操作。若原数据库账号仅允许旧内网来源，单独为回环地址授权。
3. **复用现有 MinIO。** 检查 `sudo docker port minio` 和 `sudo docker inspect --format '{{json .Mounts}}' minio`。如果原容器只发布到旧内网 IP，需按下方步骤更换端口映射。若 `127.0.0.1:9000` 已可访问且只有本机能访问，跳过此步骤。已有数据不要执行第 3 节的新建存储命令。
4. **调整服务与入口。** 对照第 4 节只更新原 `.env` 里的地址、端口和 Worker 配置。按第 5 节启动两个进程。保留原证书，按第 6 节替换两个 HTTPS 站点的转发配置，去掉旧的 `upstream convertduck_api` 和所有指向其他服务器的转发。检查两个域名的 A 记录及可能遗留的 AAAA 记录。
5. **验收后恢复流量。** 按第 7 节确认两类队列、上传、转换和下载正常，再取消旧节点访问权限。若仍通过组网软件管理服务器，请保留管理通道。

### 原容器只绑定旧内网地址时

Docker 的[端口发布参数](https://docs.docker.com/engine/network/port-publishing/)在创建容器时设置。若原来通过 Compose 管理，在原服务里只改端口映射，保留原镜像、环境、命令和卷，再对该服务执行 `sudo docker compose up -d 服务名`。如果使用旧教程的 `docker run`，仅在确认容器名为 `minio`、原挂载为 `/opt/minio/data:/data` 且启动参数一致时使用以下示例。

先把原 `MINIO_ROOT_USER` 和 `MINIO_ROOT_PASSWORD` 写入仅 root 可读的 `/etc/convertduck/minio.env`，保留原来的其他环境项。确认旧卷已有数据、凭据正确、已有备份后再停旧容器。避免同时启动两个实例写同一目录。

```bash
sudo install -d -m 700 /etc/convertduck
sudoedit /etc/convertduck/minio.env
sudo chmod 600 /etc/convertduck/minio.env
image=$(sudo docker inspect --format '{{.Image}}' minio)
sudo docker stop minio && sudo docker rename minio minio-before-single
sudo docker run -d --name minio --restart unless-stopped \
  --env-file /etc/convertduck/minio.env \
  -p 127.0.0.1:9000:9000 -p 127.0.0.1:9001:9001 \
  --mount type=bind,src=/opt/minio/data,dst=/data \
  "$image" server /data --console-address ":9001"
curl -fsSI http://127.0.0.1:9000/minio/health/live
```

容器启动后，用 `mc alias set local http://127.0.0.1:9000` 按提示输入原凭据，确认 `mc stat local/convertduck` 能访问原桶。自定义桶名请相应替换。

**回滚。** 先暂停流量，停止新 Worker 和 API。若更换过 MinIO 容器，先停新容器，再恢复原网络绑定并启动保留的 `minio-before-single`。恢复原代码、配置及对应的依赖版本。若旧节点已经下线，回滚时仍将 Nginx 指向本机 API，并在本机启动 `WORKER_ROLES=document,video` 的 Worker。数据库变更按实际迁移记录核对，避免用旧备份覆盖切换后新写入的数据。

## 1. 新服务器准备

以下使用 Ubuntu 24.04、Bash、具备 sudo 权限的普通部署账号和 `/opt/convertduck` 目录。系统组件用 sudo 安装，应用和 PM2 进程以部署账号运行。安全组对外提供 TCP 80 和 443，单独保留受限的 SSH 管理入口。不要对公网开放 3000、3306、6379、9000 或 9001。

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git build-essential nginx \
  mysql-server redis-server redis-tools certbot python3-certbot-nginx
sudo systemctl enable --now nginx mysql redis-server
```

原主机也要安装以下转换工具。Office 和图片转 PDF 使用 LibreOffice，PDF 转图片和文本使用 Poppler，视频转 GIF 使用 FFmpeg。

```bash
sudo apt-get install -y ffmpeg libreoffice-writer libreoffice-calc \
  libreoffice-impress libreoffice-draw poppler-utils fontconfig fonts-noto-cjk locales
sudo locale-gen zh_CN.UTF-8
fc-list :lang=zh | head -5
libreoffice --version
pdftoppm -v
pdftotext -v
ffmpeg -version | head -1
```

新装示例采用 [Node.js 24 LTS](https://nodejs.org/en/about/previous-releases) 和 [NodeSource](https://github.com/nodesource/distributions)。已有受支持的 Node.js 和 PM2 可跳过安装。

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x -o "$HOME/nodesource-setup.sh"
sudo bash "$HOME/nodesource-setup.sh"
sudo apt-get install -y nodejs
sudo npm install -g pm2
node -v
npm -v
pm2 -v
```

## 2. 本机 MySQL 和 Redis

在 `/etc/mysql/mysql.conf.d/mysqld.cnf` 的 `[mysqld]` 段将 `bind-address` 改为 `127.0.0.1`，重启 `sudo systemctl restart mysql`。参阅 [MySQL 监听配置](https://dev.mysql.com/doc/refman/8.4/en/server-system-variables.html#sysvar_bind_address)。

仅全新安装时进入 `sudo mysql`，换成独立的强密码后执行以下初始化。表结构由第 5 节的 Knex 迁移创建。

```sql
CREATE DATABASE convertduck CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'convertduck'@'127.0.0.1' IDENTIFIED BY '替换为数据库密码';
GRANT ALL PRIVILEGES ON convertduck.* TO 'convertduck'@'127.0.0.1';
EXIT;
```

编辑 `/etc/redis/redis.conf` 的对应设置。新装时为 Redis 单独生成密码，推荐使用随机十六进制字符串。已有 Redis 使用原认证方式，确保重启前已持久化队列。参阅 [Redis 网络与认证配置](https://redis.io/docs/latest/operate/oss_and_stack/management/security/)。

```conf
bind 127.0.0.1
protected-mode yes
requirepass 替换为Redis密码
```

```bash
sudo systemctl restart redis-server
mysql -h 127.0.0.1 -u convertduck -p convertduck -e 'SELECT 1'
redis-cli -h 127.0.0.1 --askpass ping
```

确认分别返回 `1` 和 `PONG`。

## 3. 全新安装本机对象存储

应用通过 S3 接口访问本机私有桶。可复用本机已有的兼容服务，需支持预签名 PUT、GET 和分片上传。以下只演示全新安装。原 [MinIO 社区仓库](https://github.com/minio/minio)已归档，此处示例选用 [MinIO AIStor 单机容器](https://docs.min.io/aistor/installation/container/install/)，可按官方说明获取单机免费许可证并保存到 `$HOME/minio.license`。仅此新装示例用到该许可证。

```bash
sudo apt-get install -y docker.io
sudo systemctl enable --now docker
sudo install -d -m 700 /etc/convertduck
sudo install -d /opt/minio/data
sudo install -m 600 "$HOME/minio.license" /etc/convertduck/minio.license
sudoedit /etc/convertduck/minio.env
sudo chmod 600 /etc/convertduck/minio.env
```

在上面的 `minio.env` 中写入 `MINIO_ROOT_USER=独立管理员名` 和 `MINIO_ROOT_PASSWORD=独立随机强密码`，各占一行。替换占位值，妥善保管[管理员凭据](https://docs.min.io/aistor/reference/aistor-server/settings/root-credentials/)。

```bash
sudo docker pull quay.io/minio/aistor/minio
sudo docker run -d --name minio --restart unless-stopped \
  --env-file /etc/convertduck/minio.env \
  -p 127.0.0.1:9000:9000 -p 127.0.0.1:9001:9001 \
  -v /opt/minio/data:/mnt/data \
  -v /etc/convertduck/minio.license:/minio.license \
  quay.io/minio/aistor/minio minio server /mnt/data \
  --license /minio.license --console-address ":9001"
curl -fsSI http://127.0.0.1:9000/minio/health/live
```

确认返回 HTTP 200 后安装客户端，执行 `mc alias set` 时按提示输入管理员凭据。保持桶为私有，仅对新桶的上传和输出目录设置[一天过期规则](https://docs.min.io/aistor/reference/cli/mc-ilm-rule/mc-ilm-rule-add/)，实际回收由存储服务异步执行。

```bash
arch=$(dpkg --print-architecture)
curl -fsSL "https://dl.min.io/aistor/mc/release/linux-$arch/mc" -o "$HOME/mc"
sudo install -m 755 "$HOME/mc" /usr/local/bin/mc
mc alias set local http://127.0.0.1:9000
mc mb --ignore-existing local/convertduck
mc ilm rule add --prefix uploads/ --expire-days 1 local/convertduck
mc ilm rule add --prefix outputs/ --expire-days 1 local/convertduck
mc ilm rule ls local/convertduck
```

为后端生成[仅限该桶的访问密钥](https://docs.min.io/aistor/reference/cli/admin/mc-admin-accesskey/mc-admin-accesskey-create/)。在受信任的终端操作，保存返回的 Access Key 和 Secret Key 供第 4 节使用，勿将输出发到日志或聊天中。

```bash
cat > "$HOME/convertduck-policy.json" <<'JSON'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetBucketLocation", "s3:ListBucket", "s3:ListBucketMultipartUploads"],
      "Resource": ["arn:aws:s3:::convertduck"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject",
                 "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"],
      "Resource": ["arn:aws:s3:::convertduck/uploads/*", "arn:aws:s3:::convertduck/outputs/*"]
    }
  ]
}
JSON
mc admin accesskey create local/ --policy "$HOME/convertduck-policy.json"
```

## 4. 准备代码和环境变量

仅新服务器执行克隆和复制。已有项目直接编辑原 `server/.env`。

```bash
sudo install -d -o "$(id -un)" -g "$(id -gn)" /opt/convertduck
git clone https://github.com/xiwei26/ConvertDuck.git /opt/convertduck
cd /opt/convertduck/server
install -m 600 .env.example .env
```

编辑 `/opt/convertduck/server/.env`，按以下示例核对单机配置。模板见 [server/.env.example](../server/.env.example)。

```dotenv
NODE_ENV=production
API_HOST=127.0.0.1
PORT=3000
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=convertduck
DB_NAME=convertduck
REDIS_URL=redis://:替换为Redis密码@127.0.0.1:6379
S3_ENDPOINT=http://127.0.0.1:9000
S3_INTERNAL_ENDPOINT=http://127.0.0.1:9000
S3_PUBLIC_URL=https://files.xiwei1993.xyz
S3_BUCKET=convertduck
S3_REGION=us-east-1
PUBLIC_BASE_URL=https://api.xiwei1993.xyz
WORKER_ROLES=document,video
```

- 填写 `DB_PASSWORD`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`WX_APPID` 和 `WX_SECRET`，按实际微信回调配置填写 `WX_CALLBACK_TOKEN`。新装时为 `JWT_SECRET` 生成独立随机密钥，例如使用 `openssl rand -hex 32`。不要提交 `.env`。
- Redis 密码中的 URL 特殊字符需百分号编码。原来使用其他库号时保留地址末尾的 `/库号`。
- `S3_INTERNAL_ENDPOINT` 优先于 `S3_ENDPOINT`，两者相同时可以删除前者。清除遗留的旧内网地址，`S3_PUBLIC_URL` 则必须是小程序可用的 HTTPS 地址。
- 原主机的 `WORKER_ROLES=` 空值在新版中也会启用两类任务。若原值只有一种，改为 `document,video`。

## 5. 启动 API 和 Worker

在同一个部署账号下操作。先清除登录脚本、服务配置和当前 shell 中残留的旧连接变量。PM2 可能保留旧环境，迁移后若仍连接旧地址，在维护窗口仅将对应的 `convertduck-api`、`convertduck-worker` 从当前 PM2 进程列表移除，再从干净的登录环境按下列步骤启动。不要重启其他应用。

```bash
cd /opt/convertduck/server
chmod 600 .env
npm ci
npm run migrate
pm2 startOrReload ecosystem.config.js --update-env
pm2 status
curl -fsS http://127.0.0.1:3000/health
npm run check:backend
```

等两个进程均为 `online` 且检查通过后执行 `pm2 save`。首次部署再执行 `pm2 startup systemd`，按提示运行生成的 sudo 命令。参阅 [PM2 开机自启](https://pm2.keymetrics.io/docs/usage/startup/)。

日常更新时暂停流量，等待运行中任务完成，执行 `pm2 stop convertduck-api convertduck-worker`。在仓库根目录执行 `git pull --ff-only`，再执行本节命令并验收。单独调试可分别用 `npm start` 和 `npm run worker`，避免与 PM2 重复启动。

## 6. Nginx 和 HTTPS

新站点先确保两个域名都解析到本机。在 `/etc/nginx/sites-available/convertduck` 写入两个临时 HTTP 站点，仅用于[签发和安装证书](https://eff-certbot.readthedocs.io/en/latest/using.html#nginx)。

```nginx
server {
    listen 80;
    server_name api.xiwei1993.xyz;
    location / { return 404; }
}
server {
    listen 80;
    server_name files.xiwei1993.xyz;
    location / { return 404; }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/convertduck /etc/nginx/sites-enabled/convertduck
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx --redirect -d api.xiwei1993.xyz -d files.xiwei1993.xyz
```

**已有 HTTPS 站点从这里开始。** 保留证书、监听和 HTTP 跳转指令。在 `api.xiwei1993.xyz` 的 HTTPS `server` 块中替换原来的 `location /`，同时更新已有的请求体大小设置，避免重复配置。视频通过 API 上传，预留 50 MB 文件及表单开销。

```nginx
client_max_body_size 60m;
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;
}
```

在 `files.xiwei1993.xyz` 的 HTTPS `server` 块中替换原来的 `location /`。保留[原始 Host 和请求路径](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)及查询参数，避免破坏签名。关闭[文件传输缓冲](https://docs.min.io/aistor/installation/linux/load-balancing/)和包含临时签名的访问日志。不要代理管理控制台。

```nginx
client_max_body_size 60m;
location / {
    access_log off;
    proxy_pass http://127.0.0.1:9000;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
sudo certbot renew --dry-run
```

## 7. 验收与排错

```bash
cd /opt/convertduck/server
npm run check:backend
curl -fsS http://127.0.0.1:3000/health
curl -fsS https://api.xiwei1993.xyz/health
curl -fsSI https://files.xiwei1993.xyz/minio/health/live
sudo ss -lntp | grep -E ':(3000|3306|6379|9000|9001) '
pm2 logs convertduck-worker --lines 30 --nostream
```

`/health` 仅确认 API 可响应。`check:backend` 先检查内部服务地址是否为本机，再检查 MySQL、Redis、对象存储和两个队列的本机消费者。自检账号需要对桶执行 HeadBucket 和在 Redis 中查看客户端列表的权限。服务检查失败时命令以 1 退出。转换程序缺失会单独显示警告，请按第 1 节补齐并以 Worker 的运行账号再次检查。若 PM2 刚启动，等进程完成初始化后再检查一次。确认各内部服务只监听本机，然后走完以下流程。

1. 在微信公众平台核对[服务器域名](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/network.html)。`request` 包含 API 和文件两个 HTTPS 域名，`uploadFile` 包含 API 域名，`downloadFile` 包含文件域名。
2. 用小程序登录，提交小于 5 MB 的中文 Office 文件转 PDF，确认本机 Worker 完成任务、结果能下载、中文显示正常且历史记录更新。
3. 使用大于 5 MB 且不超过 20 MB 的 PDF 测试分片上传、提取指定页，再合并两份 PDF 并打开结果。检查系统 CPU、内存和磁盘余量。

| 现象 | 处理 |
| --- | --- |
| HTTPS 502 | 核对域名解析、证书、`sudo nginx -t` 和两个本机端口。确认旧 upstream 已移除。 |
| 任务一直排队 | 查看 `pm2 status` 和 Worker 日志，核对两进程的 Redis 连接、库号和 `WORKER_ROLES`，排除 PM2 留存的旧环境。 |
| `upload-url` 返回 401 | 确认沿用原 JWT 密钥，并重新登录。不要打印凭据。 |
| 上传或下载返回 403 | 检查 `S3_PUBLIC_URL`、文件站点的 `Host`、服务器时钟和桶权限。签名地址过期后重新获取。 |
| Office 或 PDF 转换失败 | 以部署账号执行第 1 节的工具检查，确认 `server/tmp` 可写、磁盘空间充足、中文字体已安装。 |
| 视频任务报 `Cannot find ffmpeg` | 检查 PM2 运行账号下的 `command -v ffmpeg`。若使用自定义安装路径，可在 `server/.env` 设置 `FFMPEG_PATH` 为可执行文件的绝对路径，重载 Worker 后复查。 |
| 文件已过期 | API 每小时检查本机临时目录，清理超过一天的文件。对象存储按桶的生命周期规则独立回收，清理后需重新转换。 |

### 登录一直转圈或公网返回 504

`npm run check:backend` 只检查本机 API。在部署服务器上依次测试 Node.js、本机 HTTPS 站点和公网域名。最后一条命令发送空 JSON，预期收到 HTTP 400 和 `LOGIN_BAD_REQUEST`。它只验证登录路由，不会联系微信或创建用户。

```bash
curl -sS --max-time 6 -w ' 本机 API HTTP %{http_code}\n' http://127.0.0.1:3000/health
curl -sS --max-time 6 --resolve api.xiwei1993.xyz:443:127.0.0.1 -w ' 本机 HTTPS %{http_code}\n' https://api.xiwei1993.xyz/health
curl -sS --max-time 10 -w ' 公网 HTTP %{http_code}\n' https://api.xiwei1993.xyz/health
curl -sS --max-time 10 -H 'Content-Type: application/json' -d '{}' -w ' 登录 HTTP %{http_code}\n' https://api.xiwei1993.xyz/api/auth/login
```

- 本机 API 未返回 `{"ok":true}` 时，用 `pm2 status` 确认 `convertduck-api` 在线并监听本机 3000 端口。
- 本机 API 正常且本机 HTTPS 超时时，检查 Nginx 是否监听本机 443 端口。使用宝塔时，打开「网站 → api.xiwei1993.xyz → 反向代理」，按第 6 节修改现有规则，保留 `/api/` 路径。目标为 `http://127.0.0.1:3000`。文件域名仍走 9000 端口。
- 本机 HTTPS 正常且公网失败时，核对域名解析和上游代理是否仍指向旧服务器。
- 各项均符合预期后再用小程序登录。若仍失败，可用 `pm2 logs convertduck-api --nostream --lines 60 | grep -F '[auth.login]'` 查看错误类别。`WECHAT_CONFIG` 需核对小程序账号与后端微信配置，`WECHAT_TIMEOUT` 需检查服务器到微信的网络，`LOGIN_DATABASE` 需检查数据库连接和迁移状态。空请求测试产生的 `LOGIN_BAD_REQUEST` 可忽略。

### multipart-init 返回 500

检查 `curl -fsSI http://127.0.0.1:9000/minio/health/live` 和 `mc stat local/convertduck`。若旧桶突然消失，先核对卷挂载、实例地址和桶名。仅在确认是新装缺桶、`mc` 已指向正确的本地实例时执行 `mc mb --ignore-existing local/convertduck`，再配置第 3 节的生命周期规则和权限。
