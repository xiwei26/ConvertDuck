# 文档格式转换 SKILL

## 功能说明

将文档从一种格式转换为另一种格式。支持 PDF、Word、Excel、PPT 和图片之间的互转。

## 适用场景

当用户表达文档转换需求时触发：

- "帮我把这个 PDF 转成 Word"
- "把这个 Excel 转成 PDF"
- "Word 文档转 PDF"
- "PDF 转图片"

## 支持的转换

| 源格式 | 可转换目标 |
|--------|-----------|
| PDF | DOCX (Word), PNG (图片), JPG (图片) |
| PNG/JPG/JPEG | PDF |
| DOC/DOCX (Word) | PDF |
| XLS/XLSX (Excel) | PDF |
| PPT/PPTX (PowerPoint) | PDF |

## 原子接口

### convertDocument

将文件从源格式转换为目标格式。

**参数:**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| filePath | string | 是 | 本地文件临时路径 |
| fileName | string | 是 | 文件名（含扩展名） |
| fileSize | number | 是 | 文件大小（字节） |
| sourceFormat | string | 是 | 源格式：pdf/png/jpg/jpeg/doc/docx/xls/xlsx/ppt/pptx |
| targetFormat | string | 是 | 目标格式：pdf/docx/png/jpg |
| pageSize | string | 否 | 页面尺寸，默认 default，可选 a4、letter |

**返回:**
```json
{
  "success": true,
  "taskId": "xxx",
  "downloadUrl": "https://...",
  "sourceFormat": "pdf",
  "targetFormat": "docx",
  "status": "completed"
}
```

## 转换流程

1. 文件上传到 MinIO 存储
2. 后端创建异步转换任务
3. 轮询任务状态直到完成
4. 返回可下载的结果文件 URL

## 限制

- 文件最大 20MB
- 转换处理需要一定时间（通常 10-60 秒）
