# 转换鸭 (ConvertDuck)

转换鸭（ConvertDuck）是一款微信小程序，提供文档转换、PDF 分页与合并、图片转换和单位换算。全部后端服务可在一台服务器上运行。已有部署请先看[单机迁移步骤](docs/backend-deployment.md#已有服务器原地迁移)。

## 🚀 核心特性

- **文档与 PDF** 支持 Office 文档及图片转 PDF、PDF 提取文字生成 Word、PDF 首页转图片、提取指定页和合并文件。
- **图片转换** 将图片上传检测，通过后在小程序端用 Canvas 导出。
- **单位转换**：支持长度、重量、温度、面积、汇率、时区、速度和数据存储等常见单位换算。
- **视频转 GIF**：后端已保留 MP4 视频转 GIF 能力，当前不作为首页主入口展示。
- **即用即走**：无需下载安装桌面软件，通过微信小程序即可完成日常办公转换需求。
- **转换历史** 可查看服务端最近 10 条转换记录。

## 🏗️ 系统架构

原生微信小程序通过两个 HTTPS 域名访问同一台服务器。Nginx 将 API 请求转给本机 Express，将文件请求转给本机 MinIO。文档和 PDF 使用预签名地址直传，API 验证用户和文件归属后创建任务。

API 和 Worker 分开运行。Worker 从本机 Redis 的两个 Bull 队列读取任务，用 LibreOffice、Poppler、pdf-lib 或 FFmpeg 转换，结果存回 MinIO。MySQL 保存用户和转换记录。

## 📁 目录结构

```text
.
├── components/          # 小程序通用组件
├── pages/               # 小程序页面
│   ├── index/           # 首页（功能入口）
│   ├── convert-image/   # 图片转换
│   ├── convert-document/ # 文档转换
│   ├── pdf-tools/       # PDF 分页与合并
│   ├── convert-video/   # 视频转 GIF（当前首页未启用）
│   ├── unit-convert/    # 单位转换
│   ├── history/         # 转换历史
│   └── profile/         # 个人中心
├── server/              # 后端服务
│   ├── src/
│   │   ├── controllers/ # 控制层
│   │   ├── migrations/  # 数据库迁移
│   │   ├── models/      # 数据库模型
│   │   ├── routes/      # 路由定义
│   │   ├── services/    # 业务逻辑
│   │   └── workers/     # 异步转换任务
│   ├── ecosystem.config.js # 单机 PM2 进程配置
│   └── knexfile.js      # 数据库迁移配置
├── utils/               # 小程序工具类
└── README.md
```

## 🛠️ 开发环境搭建

### 1. 前端（小程序）
1. 使用微信开发者工具导入项目根目录。
2. 在 `project.config.json` 中配置你的 `AppID`。
3. 当前正式 API 域名为 `https://api.xiwei1993.xyz`。正式发布前需在微信公众平台配置 request/uploadFile/downloadFile 合法域名；本地临时联调才可在开发者工具中开启“不校验合法域名”。

### 2. 包体积策略
- 主包仅保留首页、用户中心、结果页、公共组件和公共工具。
- 文档转换、PDF 工具、图片转换、单位转换、历史记录和视频转 GIF 页面通过 `app.json` 的 `subPackages` 分包加载。
- `project.config.json` 的 `packOptions.ignore` 会在上传时排除 `server/`、`docs/`、`tests/`、`assets/`、`.superpowers/`、`.cloudbase/`、`README.md` 和 `AGENTS.md`。
- `assets/` 下的大图当前没有被小程序页面引用；如后续要在小程序内使用图片，请放入实际页面需要的轻量资源，或使用 CDN/远程 HTTPS 资源。

### 3. 后端服务
按[单机部署指南](docs/backend-deployment.md)准备本机 MySQL、Redis、MinIO、转换工具和 `server/.env`。已有配置请保留原凭据和数据，核对所有服务的地址。

在 `server/` 中执行 `npm ci` 和 `npm run migrate`。生产环境使用 `pm2 startOrReload ecosystem.config.js --update-env` 同时管理两个进程。本地调试可分别运行 `npm start` 和 `npm run worker`。最后执行 `npm run check:backend` 核对单机服务与两个队列。

## 📅 迭代计划

- **第一期 (MVP)**：完成图片转换、单位转换和基础账号能力。
- **第二期**：完善服务端转换能力，并评估恢复视频转 GIF 首页入口。
- **第三期**：支持批量转换及会员体系。

---

## 📄 开源协议

[MIT License](LICENSE)
