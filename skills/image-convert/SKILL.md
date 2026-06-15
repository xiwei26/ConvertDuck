# 图片格式转换 SKILL

## 功能说明

将图片从一种格式转换为另一种格式。支持 PNG、JPG、WEBP 三种格式之间的互转，可调节输出质量。

## 适用场景

当用户表达图片格式转换需求时触发：

- "帮我把这张 PNG 转成 JPG"
- "图片转 WEBP"
- "把这个图片压缩一下，转成 80% 质量的 JPG"

## 支持的格式

| 源格式 | 可转换目标 |
|--------|-----------|
| PNG | JPG, WEBP |
| JPG | PNG, WEBP |
| WEBP | PNG, JPG |

## 原子接口

### convertImage

将图片从一种格式转换为另一种格式，支持质量调节。

**参数:**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| filePath | string | 是 | 本地图片临时路径 |
| targetFormat | string | 是 | 目标格式：png/jpg/webp |
| quality | number | 否 | 输出质量 0-100，默认 90 |

**返回:**
```json
{
  "success": true,
  "resultPath": "...",
  "sourceFormat": "png",
  "targetFormat": "jpg",
  "size": 123456
}
```

## 转换方式

- **优先使用本地 Canvas 2D API** 进行转换（纯前端处理，速度快且无流量消耗）
- 如果 AI 独立 JS 环境不支持 Canvas API，则回退到后端转换
- 所有图片转换前会进行内容安全检测

## 限制

- 图片最大 10MB
- 质量范围 0-100
