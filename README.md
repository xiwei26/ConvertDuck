# 转换鸭 (ConvertDuck)

转换鸭（ConvertDuck）是一款微信小程序，提供轻量级文件格式转换和常用工具服务。它致力于提供“快速、免费、好用”的日常办公体验，目前首页主入口包含图片转换和单位转换，文档、音频等能力逐步上线中。

## 🚀 核心特性

- **高效图片转换**：利用 WebAssembly (WASM) 技术，在小程序前端实现 PNG/JPG/WEBP 格式互转及压缩，无需上传服务器，秒级出结果。
- **单位转换**：支持长度、重量、温度、面积、汇率、时区、速度和数据存储等常见单位换算。
- **视频转 GIF**：后端已保留 MP4 视频转 GIF 能力，当前不作为首页主入口展示。
- **即用即走**：无需下载安装桌面软件，通过微信小程序即可完成日常办公转换需求。
- **转换历史**：自动记录最近的转换任务，方便随时找回。

## 🏗️ 系统架构

项目采用前后端分离架构：

- **前端层 (微信小程序)**：
  - 负责 UI 交互和轻量级转换任务（WASM）。
  - 使用 原生小程序框架 + Skyline 渲染器。
- **后端层 (Node.js)**：
  - 处理登录、用户、转换任务、转换历史和文件下载接口。
  - 技术栈：Express + FFmpeg + Bull (任务队列) + Redis。
- **存储层**：
  - MySQL/PostgreSQL 存储用户信息和转换记录。
  - Redis 负责会话管理和队列。
  - 服务器本地磁盘临时存储转换文件。

## 🛠️ 技术选型

### 前端
- **框架**：原生微信小程序 (Skyline)
- **UI 组件**：WeUI / Vant Weapp
- **转换引擎**：WebAssembly (libwebp/libjpeg)

### 后端
- **框架**：Node.js (Express)
- **转换引擎**：FFmpeg (fluent-ffmpeg)
- **任务队列**：Bull + Redis
- **数据库**：MySQL / PostgreSQL + Knex.js

## 📁 目录结构

```text
.
├── components/          # 小程序通用组件
├── pages/               # 小程序页面
│   ├── index/           # 首页（功能入口）
│   ├── convert-image/   # 图片转换
│   ├── convert-video/   # 视频转 GIF（当前首页隐藏）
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
│   └── knexfile.js      # 数据库配置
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
- 图片转换、单位转换、历史记录和视频转 GIF 页面通过 `app.json` 的 `subPackages` 分包加载。
- `project.config.json` 的 `packOptions.ignore` 会在上传时排除 `server/`、`docs/`、`tests/`、`assets/`、`.superpowers/`、`.cloudbase/`、`README.md` 和 `AGENTS.md`。
- `assets/` 下的大图当前没有被小程序页面引用；如后续要在小程序内使用图片，请放入实际页面需要的轻量资源，或使用 CDN/远程 HTTPS 资源。

### 3. 后端服务
1. 进入 `server` 目录：`cd server`
2. 安装依赖：`npm install`
3. 配置环境变量：复制 `.env.example` 为 `.env` 并填写相关配置（数据库、Redis 等）。
4. 运行数据库迁移：`npx knex migrate:latest`
5. 启动服务：`npm run dev`

## 📅 迭代计划

- **第一期 (MVP)**：完成图片转换、单位转换和基础账号能力。
- **第二期**：完善服务端转换能力，并评估恢复视频转 GIF 首页入口。
- **第三期**：支持批量转换及会员体系。

---

## 📄 开源协议

[MIT License](LICENSE)
