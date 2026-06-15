# PDF 专项工具 SKILL

## 功能说明

提供 PDF 文件的专项处理能力：PDF 分页提取和 PDF 多文件合并。

## 适用场景

当用户表达以下需求时触发：

- **PDF 分页**："帮我从这个 PDF 里提取第 1-3 页和第 5 页"
- **PDF 合并**："把这几个 PDF 合并成一个文件"

## 原子接口

### 1. splitPdf — PDF 分页提取

从 PDF 中按页码范围提取指定页面，生成新的 PDF。

**参数:**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| filePath | string | 是 | 本地文件临时路径 |
| fileName | string | 是 | 文件名 |
| fileSize | number | 是 | 文件大小（字节） |
| pages | string | 是 | 页码范围，如 "1-3, 5, 8-10" |

**返回:**
```json
{
  "success": true,
  "taskId": "xxx",
  "downloadUrl": "https://...",
  "pages": "1-3, 5",
  "status": "completed"
}
```

### 2. mergePdf — PDF 合并

将多个 PDF 文件按顺序合并为一个 PDF。

**参数:**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| files | Array | 是 | 文件数组，每个元素包含 filePath, fileName, fileSize |
| outputName | string | 否 | 输出文件名 |

**返回:**
```json
{
  "success": true,
  "taskId": "xxx",
  "downloadUrl": "https://...",
  "mergedCount": 3,
  "status": "completed"
}
```

## 页码格式说明

页码范围支持以下格式：
- 单页：`5`
- 连续范围：`1-3`
- 多个选择用逗号分隔：`1-3, 5, 8-10`

页码从 1 开始计数。

## 限制

- 单个 PDF 最大 20MB
- 合并时最多 10 个文件，总大小不超过 100MB
- 分页提取需服务器处理（通常 5-30 秒）
