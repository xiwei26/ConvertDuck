# PDF 分页与合并功能实现计划

> **审核记录**：本计划已通过 Gemini 和 Codex 双重技术审核（2026-06-09）

## 1. 需求概述

| 功能 | 描述 |
|------|------|
| PDF 分页 | 从 PDF 中提取指定页面，生成新的 PDF 文件 |
| PDF 合并 | 将多个 PDF 文件合并为一个 PDF 文件 |

## 2. 后端现状分析

### 2.1 已有 PDF 相关能力

| 功能 | 状态 | 实现方式 |
|------|------|----------|
| PDF → 图片 | ✅ 已支持 | pdftoppm (poppler-utils) |
| PDF → Word | ✅ 已支持 | pdftotext + pdf-parse |
| 图片 → PDF | ✅ 已支持 | LibreOffice |
| 文档 → PDF | ✅ 已支持 | LibreOffice |

### 2.2 现有架构

```
upload-url/multipart → create-job → Bull Worker → status/download
```

- 任务队列：`convert:document` / `convert:video`
- 存储：MinIO (S3 兼容)
- 任务状态：Redis + Bull Board

### 2.3 现有依赖

```
pdf-parse: 1.1.1  # 仅支持文本提取，不支持修改
sharp: 0.33.5     # 图片处理，与 PDF 无关
```

### 2.4 缺失能力

- PDF 分页：❌ 无
- PDF 合并：❌ 无
- 现有工具 `pdftoppm` / `pdftotext` 只能提取内容，无法拆分或合并 PDF

## 3. 技术方案

### 3.1 选型：pdf-lib

| 方案 | 优点 | 缺点 |
|------|------|------|
| **pdf-lib** | 纯 JavaScript，无需系统级依赖，支持创建/修改/拆分/合并 | 包体积约 500KB，全量读入内存 |
| pdftk | 功能强大 | 需要系统安装，跨平台兼容性差 |
| pdfjs-dist | Mozilla 出品，解析能力强 | 主要用于渲染，修改能力弱 |

**选择 pdf-lib**：零系统依赖，部署简单，功能完整。

### 3.2 pdf-lib 限制说明

> ⚠️ 以下情况 pdf-lib 可能处理不完整或丢失：

| 限制类型 | 说明 |
|----------|------|
| 加密 PDF | 部分支持，可能有兼容性问题 |
| 损坏 PDF | 会抛错，需捕获并返回友好提示 |
| XFA 表单 | 不支持 |
| PDF 签名 | 可能丢失 |
| 书签/目录 | 可能丢失 |
| 线性化 PDF | 输出非线性化 |
| 元数据 | 部分可能丢失 |
| 超大 PDF | 全量读入内存，需限制文件大小 |

### 3.3 架构设计（Gemini + Codex 共识）

**原则**：复用现有 `create-job` + Worker 队列架构，不新增独立同步 API。

#### 3.3.1 任务结构扩展

现有 `create-job` 请求体：

```json
{
  "type": "document",
  "s3Key": "uploads/123/xxx.pdf",
  "sourceFormat": "pdf",
  "targetFormat": "docx"
}
```

**新增 `operation` 字段**（Codex 建议）：

```json
{
  "type": "document",
  "s3Key": "uploads/123/xxx.pdf",
  "sourceFormat": "pdf",
  "targetFormat": "pdf",
  "operation": "pdf_split",
  "pages": "1-3, 5, 8-10"
}
```

```json
{
  "type": "document",
  "inputS3Keys": [
    "uploads/123/file1.pdf",
    "uploads/123/file2.pdf"
  ],
  "sourceFormat": "pdf",
  "targetFormat": "pdf",
  "operation": "pdf_merge"
}
```

**为什么不用 `targetFormat` 硬塞？**

- `pdf -> pdf` 不能区分"分页"还是"合并"
- 历史记录会显示不清晰
- `operation` 字段语义更明确

#### 3.3.2 合并流程（复用现有上传）

```
1. 前端依次调用 upload-url 获取预签名 URL
2. 前端 PUT 上传每个 PDF 到 S3
3. 前端调用 create-job({ operation: 'pdf_merge', inputS3Keys: [...] })
4. Worker 从 S3 下载所有文件 → 合并 → 上传结果
```

**不新增 `multipart files[]` 直传接口**，与现有架构一致。

## 4. 后端实现

### 4.1 安装依赖

```bash
cd server
npm install pdf-lib
```

### 4.2 新增函数 (`server/src/services/converter.js`)

```javascript
const { PDFDocument } = require('pdf-lib');

/**
 * 解析页码字符串
 * 支持格式: "1-3, 5, 8-10" → [1, 2, 3, 5, 8, 9, 10]
 * @param {string} pagesStr - 页码字符串
 * @param {number} totalPages - PDF 总页数
 * @returns {number[]} 页码数组（从 1 开始）
 */
function parsePages(pagesStr, totalPages) {
  const pages = new Set();
  const parts = String(pagesStr || '').split(',');

  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.includes('-')) {
      const [start, end] = trimmed.split('-').map(n => parseInt(n.trim(), 10));
      if (!isNaN(start) && !isNaN(end)) {
        for (let i = Math.max(1, start); i <= Math.min(totalPages, end); i++) {
          pages.add(i);
        }
      }
    } else {
      const num = parseInt(trimmed, 10);
      if (!isNaN(num) && num >= 1 && num <= totalPages) {
        pages.add(num);
      }
    }
  }

  // 保序去重
  return Array.from(pages).sort((a, b) => a - b);
}

/**
 * PDF 分页：提取指定页面
 * @param {string} inputPath - 输入 PDF 路径
 * @param {object} options - { pages: string } 页码字符串，如 "1-3, 5"
 * @param {function} onProgress - 进度回调
 * @returns {Promise<{ outputPath, fileName, totalPages, extractedPages }>}
 */
async function pdfSplit(inputPath, options, onProgress) {
  const fs = require('fs');
  const path = require('path');
  const { v4: uuidv4 } = require('uuid');

  if (typeof onProgress === 'function') onProgress(10);

  let srcDoc;
  try {
    const pdfBytes = fs.readFileSync(inputPath);
    srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  } catch (error) {
    throw new Error('PDF 文件无效或已损坏');
  }

  const totalPages = srcDoc.getPageCount();
  const pages = parsePages(options.pages, totalPages);

  // 校验：不能生成空 PDF
  if (pages.length === 0) {
    throw new Error('页码无效，请检查页码范围');
  }

  if (typeof onProgress === 'function') onProgress(30);

  const newDoc = await PDFDocument.create();
  const total = pages.length;

  for (let i = 0; i < total; i++) {
    const pageNum = pages[i];
    try {
      const [copiedPage] = await newDoc.copyPages(srcDoc, [pageNum - 1]);
      newDoc.addPage(copiedPage);
    } catch (error) {
      console.warn(`复制第 ${pageNum} 页失败:`, error.message);
    }

    if (typeof onProgress === 'function') {
      onProgress(30 + Math.round(((i + 1) / total) * 50));
    }
  }

  // 再次检查：确保至少有一页
  if (newDoc.getPageCount() === 0) {
    throw new Error('无法提取指定页面，请检查 PDF 文件');
  }

  if (typeof onProgress === 'function') onProgress(90);

  const pdfBytesOut = await newDoc.save();
  const fileName = `${uuidv4()}.pdf`;
  const outputPath = path.join(config.outputDir, fileName);
  fs.writeFileSync(outputPath, pdfBytesOut);

  if (typeof onProgress === 'function') onProgress(100);

  return {
    outputPath,
    fileName,
    totalPages,
    extractedPages: pages.length
  };
}

/**
 * PDF 合并：多个 PDF 合成一个
 * @param {string[]} inputPaths - 输入 PDF 路径数组（顺序即为合并顺序）
 * @param {function} onProgress - 进度回调
 * @returns {Promise<{ outputPath, fileName, totalFiles, totalPages }>}
 */
async function pdfMerge(inputPaths, onProgress) {
  const fs = require('fs');
  const path = require('path');
  const { v4: uuidv4 } = require('uuid');

  if (!inputPaths || inputPaths.length === 0) {
    throw new Error('请至少提供一个 PDF 文件');
  }

  const mergedDoc = await PDFDocument.create();
  const totalFiles = inputPaths.length;
  let totalPages = 0;

  for (let i = 0; i < totalFiles; i++) {
    const inputPath = inputPaths[i];

    try {
      const pdfBytes = fs.readFileSync(inputPath);
      const srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
      const pageIndices = srcDoc.getPageIndices();

      if (pageIndices.length > 0) {
        const pages = await mergedDoc.copyPages(srcDoc, pageIndices);
        pages.forEach(page => mergedDoc.addPage(page));
        totalPages += pages.length;
      }
    } catch (error) {
      console.warn(`合并文件 ${path.basename(inputPath)} 失败:`, error.message);
      // 继续处理其他文件
    }

    if (typeof onProgress === 'function') {
      onProgress(Math.round(((i + 1) / totalFiles) * 90));
    }
  }

  // 检查：确保至少有一页
  if (mergedDoc.getPageCount() === 0) {
    throw new Error('所有文件均无效，无法合并');
  }

  if (typeof onProgress === 'function') onProgress(95);

  const pdfBytesOut = await mergedDoc.save();
  const fileName = `${uuidv4()}.pdf`;
  const outputPath = path.join(config.outputDir, fileName);
  fs.writeFileSync(outputPath, pdfBytesOut);

  if (typeof onProgress === 'function') onProgress(100);

  return {
    outputPath,
    fileName,
    totalFiles,
    totalPages
  };
}

module.exports = {
  // ...existing exports
  parsePages,
  pdfSplit,
  pdfMerge
};
```

### 4.3 Worker 扩展 (`server/src/workers/convertWorker.js`)

```javascript
// 在现有的 document 处理逻辑中新增
if (jobData.options.operation === 'pdf_split') {
  result = await converter.pdfSplit(localPath, jobData.options, progress);
} else if (jobData.options.operation === 'pdf_merge') {
  // 下载所有文件
  const localPaths = [];
  for (const s3Key of jobData.inputS3Keys) {
    const localPath = path.join(config.uploadDir, `${uuidv4()}.pdf`);
    await storage.downloadToFile(s3Key, localPath);
    localPaths.push(localPath);
  }
  result = await converter.pdfMerge(localPaths, progress);
  // 清理临时文件
  for (const p of localPaths) {
    try { fs.unlinkSync(p); } catch (e) { /* ignore */ }
  }
} else {
  // 现有转换逻辑
}
```

### 4.4 控制器扩展 (`server/src/controllers/convert.js`)

```javascript
// 扩展 conversionSchema
const conversionSchema = Joi.object({
  type: Joi.string().valid('video', 'document').required(),
  s3Key: Joi.string().when('operation', {
    is: Joi.exist(),
    then: Joi.optional(),
    otherwise: Joi.required()
  }),
  inputS3Keys: Joi.array().items(Joi.string()).min(2).max(10).when('operation', {
    is: 'pdf_merge',
    then: Joi.required(),
    otherwise: Joi.forbidden()
  }),
  operation: Joi.string().valid('pdf_split', 'pdf_merge'),
  pages: Joi.string().when('operation', {
    is: 'pdf_split',
    then: Joi.required(),
    otherwise: Joi.forbidden()
  }),
  // ... 其他字段
});

// createJob 中验证 operation 和相关字段
```

## 5. 前端实现

### 5.1 新增页面

```
pages/pdf-tools/pdf-tools.js
pages/pdf-tools/pdf-tools.wxml
pages/pdf-tools/pdf-tools.wxss
pages/pdf-tools/pdf-tools.json
```

### 5.2 功能入口

在 `pages/index/index.js` 的 categories 中添加：

```javascript
{
  title: "PDF工具",
  desc: "分页 / 合并",
  icon: "📑",
  path: "/pages/pdf-tools/pdf-tools",
  enabled: true
}
```

### 5.3 UI 交互（MVP 简化方案）

**分页功能：**
1. 上传 PDF 文件（复用现有上传组件）
2. 输入页码范围（文本框，如 `1-3, 5, 8-10`）
3. 点击"提取页面"
4. 等待任务完成，下载新 PDF

**合并功能：**
1. 点击"添加文件"依次上传 PDF（最多 10 个）
2. 文件列表显示，支持"上移/下移"按钮调整顺序
3. 点击"合并"
4. 等待任务完成，下载合并后的 PDF

### 5.4 微信小程序注意点（Codex 建议）

1. **分包加载**：PDF 工具非首屏核心能力，建议放入分包
2. **多文件上传**：复用现有 `upload-url` + PUT 流程
3. **排序交互**：用上移/下移按钮代替拖拽，降低实现成本
4. **无预览承诺**：MVP 不做 PDF 页数预览，用户输入页码后由后端校验
5. **状态管理**：复用现有任务状态轮询机制
6. **防重复提交**：提交中禁用按钮

## 6. 接口设计

### 6.1 PDF 分页

```
POST /api/convert/create-job
Authorization: Bearer <token>
Content-Type: application/json

Request:
{
  "type": "document",
  "s3Key": "uploads/123/xxx.pdf",
  "sourceFormat": "pdf",
  "targetFormat": "pdf",
  "operation": "pdf_split",
  "pages": "1-3, 5, 8-10"
}

Response:
{
  "taskId": "document-123",
  "status": "queued"
}
```

### 6.2 PDF 合并

```
POST /api/convert/create-job
Authorization: Bearer <token>
Content-Type: application/json

Request:
{
  "type": "document",
  "inputS3Keys": [
    "uploads/123/file1.pdf",
    "uploads/123/file2.pdf",
    "uploads/123/file3.pdf"
  ],
  "sourceFormat": "pdf",
  "targetFormat": "pdf",
  "operation": "pdf_merge"
}

Response:
{
  "taskId": "document-456",
  "status": "queued"
}
```

### 6.3 任务状态查询（复用现有）

```
GET /api/convert/status/:taskId
```

## 7. 限制与安全

### 7.1 文件限制

| 限制项 | 分页 | 合并 |
|--------|------|------|
| 单文件大小 | 20MB | 20MB |
| 文件数量 | 1 | 2-10 |
| 总大小 | 20MB | 100MB |
| 最大页数 | 500 | 500 |

### 7.2 并发控制

- 复用现有 Redis 锁机制（`userHasActiveJob`）
- 同一用户同时只能有一个转换任务

### 7.3 Worker 超时

- 当前队列超时：180 秒
- 大 PDF 合并可能需要更长时间，需监控并酌情调整

## 8. 工作量估算

| 模块 | 工作内容 | 预估时间 |
|------|----------|----------|
| 后端 - 依赖安装 | npm install pdf-lib | 5 分钟 |
| 后端 - converter.js | pdfSplit / pdfMerge + parsePages + 错误处理 | 2 小时 |
| 后端 - Worker 扩展 | 支持 operation + 多文件下载 | 1.5 小时 |
| 后端 - 控制器扩展 | schema + 参数验证 | 1 小时 |
| 后端 - 测试 | 单元测试 + 集成测试 | 1.5 小时 |
| 前端 - 页面开发 | pdf-tools 页面 + 分包配置 | 2.5 小时 |
| 前端 - 多文件上传 | 复用现有上传 + 排序列表 | 1.5 小时 |
| 前端 - 任务状态 | 复用现有轮询机制 | 1 小时 |
| 前端 - 测试 | 真机测试 + 异常流程 | 1.5 小时 |
| **总计** | | **约 13-14 小时（MVP）** |

> **完整版**（含 PDF 预览、拖拽排序、分片上传优化）：约 20-24 小时

## 9. 风险与注意事项

### 9.1 技术风险

| 风险 | 影响 | 缓解措施 |
|------|------|----------|
| pdf-lib 不支持某些 PDF | 用户上传后失败 | 友好错误提示，建议用户尝试其他工具 |
| 大文件内存溢出 | 服务崩溃 | 严格限制文件大小，监控内存 |
| 合并顺序错乱 | 用户不满意 | 明确文档说明顺序规则，UI 显示预览顺序 |
| Worker 超时 | 任务失败 | 监控超时率，按需调整超时时间 |

### 9.2 用户体验

| 问题 | 解决方案 |
|------|----------|
| 用户不知道总页数 | 后端返回错误时提示"文件共 X 页" |
| 页码输入错误 | 前端校验格式，后端返回友好错误 |
| 合并后文件过大 | 提示文件大小，建议分批处理 |

## 10. 后续扩展

- PDF 页面删除
- PDF 页面旋转
- PDF 添加水印
- PDF 压缩
- PDF 页面预览（需额外方案，如 pdf.js）

---

## 附录：审核意见摘要

### Gemini 核心建议
1. 复用 create-job + Worker 队列，不新增独立 API
2. 工作量调整为 12-16 小时

### Codex 核心建议
1. 新增 `operation` 字段区分分页/合并
2. 合并走现有预签名上传 + `inputS3Keys[]`
3. 页码越界返回 400（不能生成空 PDF）
4. 工作量：MVP 14-20 小时，完整版 2.5-3 天

### 综合结论
- 技术选型：pdf-lib ✅
- 架构：复用现有队列 + 新增 operation 字段 ✅
- 工作量：MVP 约 13-14 小时 ✅
