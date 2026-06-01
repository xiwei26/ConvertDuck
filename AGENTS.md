# AGENTS.md

本文件是 ConvertDuck / 转转鸭项目的协作规则。所有自动化代理、代码助手和人工开发者在修改本仓库时都必须遵守。

## 项目概况

ConvertDuck 是一个微信小程序项目，前端使用原生微信小程序框架，后端位于 `server/`，提供登录、用户、转换任务、转换历史和文件下载接口。

主要目录：

- `app.js`、`app.json`、`app.wxss`：小程序全局入口、配置和样式。
- `pages/`：小程序页面。
- `components/`：可复用小程序组件。
- `utils/`：前端工具方法，请优先复用这里的请求、登录和转换工具。
- `server/`：Node.js 后端服务。
- `docs/`：部署、设计和项目文档。
- `assets/`：项目视觉资产。

## 微信小程序官方最佳实践要求

开发时必须优先遵守微信小程序官方开发指南、官方 API 文档和开发者工具提示。所有小程序端开发规范以官方开发指南为准，不要把 Web、浏览器或 Node.js 前端习惯直接搬到小程序端。

凡遇到不确定、可能随平台版本变化、涉及审核/发布/安全/性能/隐私合规，或本文件没有明确覆盖的规则，必须立即查询微信官方文档确认后再实施，不要凭经验猜测。

官方文档参考：

- 小程序框架总览：https://developers.weixin.qq.com/miniprogram/dev/framework/
- 小程序网络能力：https://developers.weixin.qq.com/miniprogram/dev/framework/ability/network.html
- 小程序分包加载：https://developers.weixin.qq.com/miniprogram/dev/framework/subpackages/basic.html
- 小程序性能优化：https://developers.weixin.qq.com/miniprogram/dev/framework/performance/tips.html
- 页面生命周期与 Page：https://developers.weixin.qq.com/miniprogram/dev/framework/app-service/page.html
- 自定义组件：https://developers.weixin.qq.com/miniprogram/dev/framework/custom-component/

如果本文件与微信官方文档冲突，以微信官方文档为准，并同步更新本文件。

## 小程序端开发规则

### 文件和结构

- 页面必须按微信小程序约定放在 `pages/<page-name>/`，同名维护 `.js`、`.json`、`.wxml`、`.wxss`。
- 公共 UI 只能放在 `components/`，不要在多个页面复制大段 WXML/WXSS。
- 公共逻辑优先放在 `utils/`，页面文件只保留页面状态和交互编排。
- 修改 `app.json` 时必须确认页面路径、tabBar 路径和组件引用路径真实存在。
- 不要在小程序端引入浏览器 DOM API，例如 `document`、`window`、`localStorage`、`fetch`。
- 不要在小程序端使用 Node.js 专属模块，例如 `fs`、`path`、`crypto`，除非运行环境明确支持且已验证。

### 网络请求

- 所有 API 请求必须通过 `utils/request.js` 的统一封装发起，不要在页面里重复写 `wx.request`。
- 当前正式 API 基地址是 `https://api.xiwei1993.xyz`。
- 正式发布前必须确认微信公众平台已配置 request/uploadFile/downloadFile 合法域名。
- 开发者工具里的“不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书”只能用于本地调试，不得作为线上方案。
- 上传文件必须使用微信小程序支持的文件 API，例如 `wx.uploadFile` 或当前项目封装，不要使用浏览器 `FormData` 假设。
- 请求失败必须给用户可理解反馈，并避免吞掉错误。需要登录态时，统一处理 `401` 并清理无效 token。

### 安全

- 永远不要把 `WX_SECRET`、数据库密码、JWT 密钥、服务端私钥或任何后端密钥写进小程序端。
- `WX_APPID` 可以出现在小程序配置中，`WX_SECRET` 只能存在后端环境变量中。
- 小程序端只能存储短期必要状态，例如登录 token；不要存储敏感原始文件内容或服务端密钥。
- 所有用户身份、文件所有权、下载权限必须以后端校验为准，前端判断只能用于体验优化。
- 不要在日志、Toast、页面文案中暴露 token、openid、session_key、数据库错误或服务器堆栈。

### 性能

- 严格控制 `setData` 数据量。只传视图真正需要更新的字段，不要整页、整对象、整大列表反复 `setData`。
- 不要直接修改 `this.data` 后期待视图更新；视图更新必须通过 `setData`。
- 高频事件中不要频繁 `setData`，例如滚动、输入、进度轮询。必要时做节流或只更新变化字段。
- 大文件、图片和视频处理必须避免阻塞主线程。能本地轻量处理的放前端，重度转换交给后端 Worker。
- 首屏只加载必要数据和必要组件，非首屏内容延后加载。
- 当前 `app.json` 已使用 `lazyCodeLoading: "requiredComponents"`，新增组件时不要破坏按需注入收益。
- 当代码体积明显增长时，优先考虑分包加载，把低频页面或重功能页面放入分包。
- 主包只保留首页、tabBar 页面、首屏必要页面、公共组件和公共工具。图片转换、单位转换、历史记录、视频转换等非首屏或重功能页面应优先放入 `subPackages`。
- `project.config.json` 的 `packOptions.ignore` 必须持续排除 `server/`、`docs/`、`tests/`、`assets/`、协作工具目录和纯文档文件，避免后端代码、部署文档、测试和未引用资源进入小程序上传包。
- 图片资源要压缩后再提交，避免把无关大图放入主包。未被小程序页面直接引用的大图、设计稿、预览图和生成素材应放在上传忽略目录，或使用 CDN/远程 HTTPS 资源。
- 新增页面、组件、资源或依赖后，必须在微信开发者工具中查看“代码包大小/依赖分析”。如果主包明显增长，先评估分包、懒加载、资源压缩、删除未引用文件或上传忽略配置。

### 生命周期和状态

- 页面初始化数据放在 `data` 中；接口请求通常放在 `onLoad` 或 `onShow`，按页面语义选择。
- `onLoad` 适合读取页面参数和一次性初始化；`onShow` 适合每次返回页面都需要刷新的状态。
- 页面卸载或隐藏时，必须清理定时器、轮询、长任务标记和临时监听。
- 不要把页面私有状态放进全局 `App`，除非确实跨页面共享。
- `wx.getStorageSync` / `wx.setStorageSync` 只保存必要持久状态，避免把大对象或文件内容塞进 Storage。

### UI 和交互

- 遵守小程序组件和 WXML/WXSS 约束，避免写 Web 端不可用的 CSS 或 HTML。
- 页面文案必须是正常 UTF-8 中文，禁止提交乱码。
- 所有异步操作需要明确 loading、success、fail 或空状态。
- 文件转换流程必须防重复提交：转换中按钮禁用或显示明确状态。
- 用户可恢复的错误要给可行动建议，例如“请重新选择文件”“请稍后重试”。
- UI 改动要与现有暖色、轻量、鸭子品牌风格一致，避免无关的大幅视觉重构。

## 后端开发规则

- 后端代码位于 `server/`，不要把后端依赖或密钥引入小程序端。
- 后端环境变量放在 `server/.env`，不要提交 `.env`。
- API 服务和转换 Worker 是两个进程：`npm start` 和 `npm run worker`。
- 数据库变更必须通过 `server/src/migrations/` 管理，不要手写一次性生产 SQL 后不入库。
- 文件上传、转换和下载必须校验用户身份和文件所有权。
- 临时文件应写入后端临时目录，并由清理任务删除。

## 变更验证

小程序端改动后至少执行：

- 在微信开发者工具中重新编译。
- 检查控制台是否有 WXML、WXSS、JS 或合法域名错误。
- 走一遍被影响页面的主要用户路径。

后端改动后至少执行：

```bash
cd server
npm install
npm run migrate
npm start
```

另开终端检查：

```bash
curl http://127.0.0.1:3000/health
```

如果修改转换 Worker，还要执行：

```bash
npm run worker
```

## 提交前检查

- 不提交 `.env`、密钥、token、数据库密码、临时上传文件或生成缓存。
- 不提交乱码文案。
- 不引入未使用页面、组件、依赖或图片资源。
- 不绕过 `utils/request.js` 新增散落请求。
- 不把临时 HTTP 直连配置描述为正式上线方案。
- 文档中的部署命令必须能被新服务器逐步执行。

## 当前项目注意事项

- 前端开发联调用的 API 地址在 `utils/request.js`。
- 当前正式 API 域名是 `https://api.xiwei1993.xyz`。
- 完整后端部署教程在 `docs/backend-deployment.md`。
- 小程序正式发布前需要确认 HTTPS 证书有效，并已完成微信公众平台合法域名配置。
