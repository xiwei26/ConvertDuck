# 转换鸭 (ConvertDuck)

转换鸭（ConvertDuck）是一款微信小程序，提供文档转换、PDF 分页与合并、图片转换和单位换算。全部后端服务可在一台服务器上运行。已有部署请先看[单机迁移步骤](docs/backend-deployment.md#已有服务器原地迁移)。

## 功能和限制

| 入口 | 可用功能 |
| --- | --- |
| 普通文档转换 | Word、Excel、PPT、PNG、JPG 转 PDF。文档上限 20 MB，图片上限 10 MB。 |
| PDF 转图片 | 导出全部页面。单页得到 PNG 或 JPG，多页得到按页码命名的 ZIP，可保存到电脑或转发到微信。文件过大时可先用分页工具拆分。 |
| PDF 转 Word | 默认「保留版式」按原页尺寸和方向嵌入整页图片，文字不可编辑。「可编辑文字」提取文字并保留分页，复杂排版可能变化，没有文字层的页面以图片保留。两种模式均不做 OCR。 |
| PDF 专项工具 | 按页码提取页面，或按选择顺序合并 2 到 10 个 PDF。 |
| 图片格式转换 | 登录并通过内容安全检测后，在小程序端用 Canvas 导出 PNG、JPG 或 WebP。客户端无法编码 WebP 时提示改选格式。 |
| 常用单位换算 | 长度、重量、温度、面积、汇率、时区、速度、存储容量等。 |
| 用户中心 | 查看最近 10 条服务端转换记录，重新下载仍有效的结果，清理应用遗留的 WebP 缓存。清理不会退出登录或删除用户保存的文件。 |

视频转 GIF 的页面与服务端队列仍在仓库中，首页入口暂未开放。本地 Canvas 转换和单位换算不生成服务端历史记录。

## 单机架构

小程序使用原生 WXML、WXSS 和 JavaScript，`app.json` 配置 WebView 渲染、glass-easel 组件框架和按需加载。图片编码使用 Canvas API，文档转换在服务端执行。当前流程无需额外部署 WASM 模块或开启 Skyline。

| 服务 | 职责 |
| --- | --- |
| `https://api.xiwei1993.xyz` | Nginx 转发到本机 Express。API 负责登录、鉴权、内容检测、签发上传下载链接和创建任务。 |
| `https://files.xiwei1993.xyz` | Nginx 转发到本机 S3 兼容存储。当前部署使用 SeaweedFS，也可使用 MinIO。文档和 PDF 通过短期签名链接直传私有桶。 |
| Worker 与 Redis | 独立 Worker 进程消费 Bull 的文档和视频队列，调用 LibreOffice、Poppler、pdf-lib 或 FFmpeg，将结果写入存储。 |
| MySQL | 保存用户和转换记录，包括成功任务的对象键及文件名。下载时校验当前用户、有效期和对象是否存在，再生成短期签名。 |

历史下载窗口为任务完成后 24 小时，文件被提前删除时也会提示过期。迁移前没有文件引用的记录可以查看，无法重新下载。对象存储需单独为 `uploads/` 和 `outputs/` 设置一天的生命周期，实际删除由存储服务异步执行。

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
按[单机部署指南](docs/backend-deployment.md)准备本机 MySQL、Redis、S3 兼容存储、转换工具和 `server/.env`。指南中的 MinIO 安装和管理命令只适用于 MinIO。已有 SeaweedFS 的主机可继续使用原有私有桶和域名。

在 `server/` 中执行 `npm ci` 和 `npm run migrate`。生产环境使用 `pm2 startOrReload ecosystem.config.js --update-env` 同时管理两个进程。本地调试可分别运行 `npm start` 和 `npm run worker`。最后执行 `npm run check:backend` 核对单机服务与两个队列。

升级已有后端时，先在 `server/` 安装锁定的依赖并执行 `npm run migrate`，确认 `004_add_history_output.js` 已应用，再重启 API 和 Worker。该迁移保留原记录。后端更新后再发布小程序，以便服务端能识别 Word 转换模式和历史下载接口。

## 开源协议

MIT License
