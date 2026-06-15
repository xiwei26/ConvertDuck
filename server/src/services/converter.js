const fs = require('fs');
const path = require('path');
const ffmpeg = require('fluent-ffmpeg');
const { v4: uuidv4 } = require('uuid');
const config = require('../config');
const { execFile, spawn, execSync } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

// 确保输出目录存在。
fs.mkdirSync(config.outputDir, { recursive: true });

const Redis = require('ioredis');
const storage = require('./storage');
const wechat = require('./wechat');
const {
  auditJobKey,
  auditJobTraceKey,
  cleanupLocalFiles,
  registerAuditTrace
} = require('../utils/videoAudit');

const redis = new Redis(config.redisUrl);
const AUDIT_TTL_SECONDS = 1800;

function getVideoDuration(inputPath) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(inputPath, (err, metadata) => {
      if (err) return reject(err);
      const duration = metadata && metadata.format && metadata.format.duration;
      resolve(Number(duration || 0));
    });
  });
}

function extractFrame(inputPath, time, outputPath) {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .seekInput(time)
      .frames(1)
      .outputOptions(['-f', 'image2', '-vcodec', 'mjpeg'])
      .save(outputPath)
      .on('end', () => resolve(outputPath))
      .on('error', reject);
  });
}

function extractAudio(inputPath, duration, outputPath) {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .duration(duration)
      .noVideo()
      .audioChannels(1)
      .audioFrequency(16000)
      .save(outputPath)
      .on('end', () => resolve(outputPath))
      .on('error', reject);
  });
}

// 使用 FFmpeg 将视频转换为 GIF，支持裁剪时长、分辨率和帧率参数。
async function videoToGif(inputPath, options, onProgress) {
  const duration = await getVideoDuration(inputPath).catch((err) => {
    throw new Error(`无法读取视频属性: ${err.message}`);
  });

  if (duration > 10) {
    throw new Error('视频时长不能超过10秒');
  }

  const jobId = options.jobId || uuidv4();
  const openid = options.openid;

  if (!openid) {
    throw new Error('缺少用户凭证，无法进行安全合规检测');
  }

  const frame1Key = `audit/${jobId}/frame1.jpg`;
  const frame2Key = `audit/${jobId}/frame2.jpg`;
  const audioKey = `audit/${jobId}/audio.mp3`;
  const auditJobRedisKey = auditJobKey(jobId);
  const traceIds = [];
  const frame1Path = path.join(config.outputDir, `audit-f1-${jobId}.jpg`);
  const frame2Path = path.join(config.outputDir, `audit-f2-${jobId}.jpg`);
  const audioPath = path.join(config.outputDir, `audit-a-${jobId}.mp3`);

  try {
    // 提取帧 1 (30%)
    await extractFrame(inputPath, Math.min(duration * 0.3, duration), frame1Path);
    // 提取帧 2 (70%)
    await extractFrame(inputPath, Math.min(duration * 0.7, duration), frame2Path);

    // 提取音频
    let hasAudio = true;
    await extractAudio(inputPath, duration, audioPath).catch((err) => {
      hasAudio = false;
      console.log('Video has no audio track, skipping audio audit:', err.message);
    });

    // 上传到 MinIO
    await storage.uploadLocalFile(frame1Key, frame1Path, 'image/jpeg');
    await storage.uploadLocalFile(frame2Key, frame2Path, 'image/jpeg');
    if (hasAudio) {
      await storage.uploadLocalFile(audioKey, audioPath, 'audio/mp3');
    }

    // 立即清理本地临时文件
    try { fs.unlinkSync(frame1Path); } catch (e) {}
    try { fs.unlinkSync(frame2Path); } catch (e) {}
    try { fs.unlinkSync(audioPath); } catch (e) {}

    // 生成微信可以访问的预签名下载链接
    const frame1Url = await storage.getPresignedDownloadUrl(frame1Key, 1800);
    const frame2Url = await storage.getPresignedDownloadUrl(frame2Key, 1800);
    const audioUrl = hasAudio ? await storage.getPresignedDownloadUrl(audioKey, 1800) : null;

    // 提交到微信安全内容审核
    const res1 = await wechat.submitMediaContentCheck({
      mediaUrl: frame1Url,
      mediaType: 2, // 图片
      openid
    });
    if (res1 && res1.trace_id) {
      traceIds.push(res1.trace_id);
      await registerAuditTrace(redis, { traceId: res1.trace_id, jobId, ttlSeconds: AUDIT_TTL_SECONDS });
    }

    const res2 = await wechat.submitMediaContentCheck({
      mediaUrl: frame2Url,
      mediaType: 2, // 图片
      openid
    });
    if (res2 && res2.trace_id) {
      traceIds.push(res2.trace_id);
      await registerAuditTrace(redis, { traceId: res2.trace_id, jobId, ttlSeconds: AUDIT_TTL_SECONDS });
    }

    if (hasAudio && audioUrl) {
      const resAudio = await wechat.submitMediaContentCheck({
        mediaUrl: audioUrl,
        mediaType: 1, // 音频
        openid
      });
      if (resAudio && resAudio.trace_id) {
        traceIds.push(resAudio.trace_id);
        await registerAuditTrace(redis, { traceId: resAudio.trace_id, jobId, ttlSeconds: AUDIT_TTL_SECONDS });
      }
    }

    if (traceIds.length === 0) {
      throw new Error('内容安全审核服务提交失败，请稍后重试');
    }

    await redis.expire(auditJobRedisKey, AUDIT_TTL_SECONDS);

    // 轮询等待结果
    let checkPassed = false;
    const startTimeLimit = Date.now();
    const timeoutMs = 60 * 1000; // 60秒超时

    while (Date.now() - startTimeLimit < timeoutMs) {
      const statuses = await redis.hgetall(auditJobRedisKey);
      let allPassed = true;
      let hasViolation = false;
      let violationDetail = '';

      for (const traceId of traceIds) {
        const status = statuses[traceId];
        if (status === 'risky' || status === 'review') {
          hasViolation = true;
          violationDetail = `检测到违规内容 (${status})`;
          break;
        }
        if (status !== 'pass') {
          allPassed = false;
        }
      }

      if (hasViolation) {
        throw new Error(`视频安全审核未通过：${violationDetail}`);
      }

      if (allPassed) {
        checkPassed = true;
        break;
      }

      await new Promise(r => setTimeout(r, 2000));
    }

    if (!checkPassed) {
      throw new Error('内容安全审核超时，请稍后重试');
    }

  } finally {
    // 清理 MinIO 文件和 Redis 映射
    for (const key of [frame1Key, frame2Key, audioKey]) {
      try { await storage.deleteFile(key); } catch (e) {}
    }
    for (const traceId of traceIds) {
      try { await redis.del(auditJobTraceKey(traceId)); } catch (e) {}
    }
    try { await redis.del(auditJobRedisKey); } catch (e) {}
    cleanupLocalFiles(fs, [frame1Path, frame2Path, audioPath]);
  }

  // 开始转码
  const fileName = `${uuidv4()}.gif`;
  const outputPath = path.join(config.outputDir, fileName);
  const width = Number(options.width || 480);
  const fps = Number(options.fps || 12);

  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .setStartTime(Number(options.startTime || 0))
      .duration(Number(options.duration || 5))
      .outputOptions([
        '-vf',
        `fps=${fps},scale=${width}:-1:flags=lanczos`,
        '-loop',
        '0'
      ])
      .on('progress', (progress) => {
        if (typeof onProgress === 'function') {
          onProgress(Math.min(Math.round(progress.percent || 0), 99));
        }
      })
      .on('end', () => {
        resolve({
          outputPath,
          fileName
        });
      })
      .on('error', reject)
      .save(outputPath);
  });
}

// 检查 LibreOffice 是否可用
function isLibreOfficeAvailable() {
  try {
    execSync('which libreoffice || which soffice', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const LIBREOFFICE_AVAILABLE = isLibreOfficeAvailable();

// 检查 pdftoppm 是否可用
function isPdftoppmAvailable() {
  try {
    execSync('which pdftoppm', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const PDFTOPPM_AVAILABLE = isPdftoppmAvailable();

// 使用 LibreOffice 将文档转换为 PDF
// 支持: doc, docx, xls, xlsx, ppt, pptx -> pdf
function documentToPdf(inputPath, options, onProgress) {
  return new Promise((resolve, reject) => {
    if (!LIBREOFFICE_AVAILABLE) {
      reject(new Error('LibreOffice 未安装，无法进行文档转换'));
      return;
    }

    const outputDir = config.outputDir;
    const taskId = uuidv4();

    if (typeof onProgress === 'function') {
      onProgress(10);
    }

    // LibreOffice 命令行转换
    // --headless: 无界面模式
    // --convert-to pdf: 转换为 PDF
    // --outdir: 输出目录
    const args = [
      '--headless',
      '--convert-to', 'pdf',
      '--outdir', outputDir,
      inputPath
    ];

    const proc = spawn('libreoffice', args, {
      stdio: 'ignore',
      env: {
        ...process.env,
        // 设置中文 locale，确保 LibreOffice 正确渲染中文字体
        LANG: 'zh_CN.UTF-8',
        LC_ALL: 'zh_CN.UTF-8',
        HOME: process.env.HOME || '/root'
      }
    });

    let completed = false;

    proc.on('close', (code) => {
      if (completed) return;
      completed = true;

      if (code !== 0) {
        reject(new Error(`LibreOffice 转换失败，退出码: ${code}`));
        return;
      }

      // 查找生成的 PDF 文件
      const inputBasename = path.basename(inputPath, path.extname(inputPath));
      const expectedPdf = path.join(outputDir, `${inputBasename}.pdf`);

      // 等待文件生成（LibreOffice 可能需要一点时间写入）
      let attempts = 0;
      const checkFile = () => {
        if (fs.existsSync(expectedPdf)) {
          // 重命名为 UUID 避免冲突
          const finalName = `${taskId}.pdf`;
          const finalPath = path.join(outputDir, finalName);
          fs.renameSync(expectedPdf, finalPath);

          if (typeof onProgress === 'function') {
            onProgress(100);
          }

          resolve({
            outputPath: finalPath,
            fileName: finalName
          });
        } else if (attempts < 20) {
          attempts++;
          setTimeout(checkFile, 500);
        } else {
          reject(new Error('转换后的 PDF 文件未找到'));
        }
      };
      checkFile();
    });

    proc.on('error', (err) => {
      if (completed) return;
      completed = true;
      reject(new Error(`LibreOffice 启动失败: ${err.message}`));
    });

    // 进度模拟
    if (typeof onProgress === 'function') {
      let progress = 10;
      const interval = setInterval(() => {
        if (completed) {
          clearInterval(interval);
          return;
        }
        progress = Math.min(progress + 5, 90);
        onProgress(progress);
      }, 500);
    }
  });
}

// 使用 poppler-utils 的 pdftoppm 将 PDF 转换为图片
async function pdfToImage(inputPath, options, onProgress) {
  const sharp = require('sharp');

  const isJpg = options.targetFormat === 'jpg';
  const fileName = `${uuidv4()}.${isJpg ? 'jpg' : 'png'}`;
  const outputPath = path.join(config.outputDir, fileName);

  if (!PDFTOPPM_AVAILABLE) {
    throw new Error('PDF 转图片需要安装 poppler-utils (pdftoppm)');
  }

  if (typeof onProgress === 'function') {
    onProgress(10);
  }

  // 使用 pdftoppm 将 PDF 第一页转为 PNG/JPG
  const tempPrefix = path.join(config.outputDir, `${uuidv4()}`);

  // pdftoppm 参数：-png 输出 PNG，-singlefile 不加页码后缀，-r 150 DPI，-f 1 -l 1 只转第一页
  const args = isJpg
    ? ['-jpeg', '-singlefile', '-r', '150', '-f', '1', '-l', '1', inputPath, tempPrefix]
    : ['-png', '-singlefile', '-r', '150', '-f', '1', '-l', '1', inputPath, tempPrefix];

  // 使用 execFile 避免 shell 注入风险
  await execFileAsync('pdftoppm', args);

  if (typeof onProgress === 'function') {
    onProgress(60);
  }

  const rawPath = `${tempPrefix}.${isJpg ? 'jpg' : 'png'}`;

  if (!fs.existsSync(rawPath)) {
    throw new Error('PDF 转图片失败：输出文件未生成');
  }

  // 使用 sharp 优化图片
  const sharpPipeline = isJpg
    ? sharp(rawPath).jpeg({ quality: 90 })
    : sharp(rawPath).png({ quality: 90 });

  await sharpPipeline.toFile(outputPath);

  // 清理临时文件
  try { fs.unlinkSync(rawPath); } catch (e) { /* ignore */ }

  if (typeof onProgress === 'function') {
    onProgress(100);
  }

  return {
    outputPath,
    fileName
  };
}

// 使用 pdftotext (poppler-utils) 将 PDF 转换为 Word（提取文本，生成简单的 docx）
async function pdfToWord(inputPath, options, onProgress) {
  const AdmZip = require('adm-zip');

  const fileName = `${uuidv4()}.docx`;
  const outputPath = path.join(config.outputDir, fileName);

  if (typeof onProgress === 'function') {
    onProgress(10);
  }

  try {
    // 使用 pdftotext 提取文本（比 pdf-lib 可靠，pdf-lib 不支持文本提取）
    let textContent = '';

    try {
      const tempTxt = path.join(config.outputDir, `${uuidv4()}.txt`);
      // 使用 execFile 避免 shell 注入
      await execFileAsync('pdftotext', ['-layout', inputPath, tempTxt]);
      textContent = fs.readFileSync(tempTxt, 'utf8');
      // 清理临时文件
      try { fs.unlinkSync(tempTxt); } catch (e) { /* ignore */ }
    } catch (err) {
      // pdftotext 不可用，尝试用 pdf-parse 作为备用
      try {
        const pdfParse = require('pdf-parse');
        const pdfBuffer = fs.readFileSync(inputPath);
        const data = await pdfParse(pdfBuffer);
        textContent = data.text || '';
      } catch (parseErr) {
        throw new Error('PDF 文本提取失败：需要安装 poppler-utils (pdftotext) 或 pdf-parse');
      }
    }

    if (typeof onProgress === 'function') {
      onProgress(40);
    }

    // 创建简单的 DOCX 文件
    // DOCX 是一个 ZIP 文件，包含 XML 文件
    const zip = new AdmZip();

    // [Content_Types].xml
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

    // _rels/.rels
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

    // word/_rels/document.xml.rels
    const documentRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
</Relationships>`;

    // word/document.xml - 简单的文档结构
    // 转义 XML 特殊字符
    const escapedText = textContent
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');

    const paragraphs = escapedText.split('\n').map(line =>
      `    <w:p><w:r><w:t xml:space="preserve">${line}</w:t></w:r></w:p>`
    ).join('\n');

    const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
${paragraphs}
  </w:body>
</w:document>`;

    // 添加文件到 ZIP
    zip.addFile('[Content_Types].xml', Buffer.from(contentTypes, 'utf8'));
    zip.addFile('_rels/.rels', Buffer.from(rels, 'utf8'));
    zip.addFile('word/_rels/document.xml.rels', Buffer.from(documentRels, 'utf8'));
    zip.addFile('word/document.xml', Buffer.from(document, 'utf8'));

    if (typeof onProgress === 'function') {
      onProgress(80);
    }

    // 写入 DOCX 文件
    zip.writeZip(outputPath);

    if (typeof onProgress === 'function') {
      onProgress(100);
    }

    return {
      outputPath,
      fileName
    };
  } catch (error) {
    throw new Error(`PDF 转 Word 失败: ${error.message}`);
  }
}

async function imageToPdf(inputPath, options, onProgress) {
  return await documentToPdf(inputPath, options, onProgress);
}

// 统一的文档转换入口
async function convertDocument(inputPath, options, onProgress) {
  const { sourceFormat, targetFormat } = options;

  // PDF -> 其他格式
  if (sourceFormat === 'pdf') {
    if (targetFormat === 'docx') {
      return await pdfToWord(inputPath, options, onProgress);
    } else if (targetFormat === 'png' || targetFormat === 'jpg') {
      return await pdfToImage(inputPath, options, onProgress);
    }
  }

  if ((sourceFormat === 'png' || sourceFormat === 'jpg' || sourceFormat === 'jpeg') && targetFormat === 'pdf') {
    return await imageToPdf(inputPath, options, onProgress);
  }

  // 其他格式 -> PDF
  if (targetFormat === 'pdf') {
    return await documentToPdf(inputPath, options, onProgress);
  }

  throw new Error(`不支持的转换: ${sourceFormat} -> ${targetFormat}`);
}

// 解析页码字符串，支持 "1-3, 5, 8-10" 格式
function parsePages(pagesStr, totalPages) {
  const pages = [];
  const seen = new Set();
  const parts = String(pagesStr || '').split(',');

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    if (trimmed.includes('-')) {
      const [startStr, endStr] = trimmed.split('-');
      const start = parseInt(startStr.trim(), 10);
      const end = parseInt(endStr.trim(), 10);
      if (isNaN(start) || isNaN(end)) continue;
      for (let i = Math.max(1, start); i <= Math.min(totalPages, end); i++) {
        if (!seen.has(i)) {
          seen.add(i);
          pages.push(i);
        }
      }
    } else {
      const num = parseInt(trimmed, 10);
      if (!isNaN(num) && num >= 1 && num <= totalPages && !seen.has(num)) {
        seen.add(num);
        pages.push(num);
      }
    }
  }

  return pages;
}

// PDF 分页：提取指定页面生成新 PDF
async function pdfSplit(inputPath, options, onProgress) {
  const { PDFDocument } = require('pdf-lib');

  if (typeof onProgress === 'function') onProgress(10);

  let srcDoc;
  try {
    const pdfBytes = fs.readFileSync(inputPath);
    srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  } catch (err) {
    throw new Error('PDF 文件无效或已损坏');
  }

  const totalPages = srcDoc.getPageCount();
  const pages = parsePages(options.pages, totalPages);

  if (pages.length === 0) {
    const error = new Error(`页码无效，文件共 ${totalPages} 页`);
    error.status = 400;
    throw error;
  }

  if (typeof onProgress === 'function') onProgress(30);

  const newDoc = await PDFDocument.create();

  for (let i = 0; i < pages.length; i++) {
    const [copiedPage] = await newDoc.copyPages(srcDoc, [pages[i] - 1]);
    newDoc.addPage(copiedPage);

    if (typeof onProgress === 'function') {
      onProgress(30 + Math.round(((i + 1) / pages.length) * 50));
    }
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

// PDF 合并：多个 PDF 合成一个
async function pdfMerge(inputPaths, options, onProgress) {
  const { PDFDocument } = require('pdf-lib');

  if (!inputPaths || inputPaths.length < 2) {
    const error = new Error('合并至少需要 2 个 PDF 文件');
    error.status = 400;
    throw error;
  }

  const mergedDoc = await PDFDocument.create();
  const totalFiles = inputPaths.length;
  let totalPages = 0;

  for (let i = 0; i < totalFiles; i++) {
    let srcDoc;
    try {
      const pdfBytes = fs.readFileSync(inputPaths[i]);
      srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    } catch (err) {
      console.warn(`合并文件 ${path.basename(inputPaths[i])} 失败:`, err.message);
      continue;
    }

    const pageIndices = srcDoc.getPageIndices();
    if (pageIndices.length > 0) {
      const copiedPages = await mergedDoc.copyPages(srcDoc, pageIndices);
      copiedPages.forEach(page => mergedDoc.addPage(page));
      totalPages += copiedPages.length;
    }

    if (typeof onProgress === 'function') {
      onProgress(Math.round(((i + 1) / totalFiles) * 90));
    }
  }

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
  videoToGif,
  documentToPdf,
  imageToPdf,
  pdfToImage,
  pdfToWord,
  convertDocument,
  parsePages,
  pdfSplit,
  pdfMerge,
  isLibreOfficeAvailable: LIBREOFFICE_AVAILABLE,
  isPdftoppmAvailable: PDFTOPPM_AVAILABLE
};
