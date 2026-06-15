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

// 使用 FFmpeg 将视频转换为 GIF，支持裁剪时长、分辨率和帧率参数。
function videoToGif(inputPath, options, onProgress) {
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

// 从视频中每秒抽取一帧，输出为 PNG 文件到 outputDir
function extractVideoFrames(inputPath, outputDir, startTime, duration) {
  const taskId = uuidv4();
  const framePattern = path.join(outputDir, `${taskId}_frame_%03d.png`);

  return new Promise((resolve) => {
    const totalSeconds = Math.ceil(Number(duration));
    ffmpeg(inputPath)
      .setStartTime(Number(startTime || 0))
      .duration(Number(duration))
      .outputOptions(['-vf', 'fps=1'])
      .on('end', () => {
        const frames = [];
        for (let i = 1; i <= totalSeconds; i++) {
          const p = path.join(outputDir, `${taskId}_frame_${String(i).padStart(3, '0')}.png`);
          if (fs.existsSync(p)) {
            frames.push({ path: p, second: i });
          }
        }
        resolve({ frames, taskId });
      })
      .on('error', (err) => {
        console.warn('视频抽帧失败:', err.message);
        resolve({ frames: [], taskId });
      })
      .output(framePattern)
      .run();
  });
}

// 从视频中提取音频，输出为 MP3 到 outputDir
function extractVideoAudio(inputPath, outputDir, startTime, duration) {
  const taskId = uuidv4();
  const audioPath = path.join(outputDir, `${taskId}_audio.mp3`);

  return new Promise((resolve) => {
    ffmpeg(inputPath)
      .setStartTime(Number(startTime || 0))
      .duration(Number(duration))
      .noVideo()
      .audioCodec('libmp3lame')
      .audioBitrate('64k')
      .on('end', () => {
        if (fs.existsSync(audioPath)) {
          resolve({ audioPath, taskId });
        } else {
          resolve(null);
        }
      })
      .on('error', (err) => {
        console.warn('视频音频提取失败:', err.message);
        resolve(null);
      })
      .save(audioPath);
  });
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
  extractVideoFrames,
  extractVideoAudio,
  isLibreOfficeAvailable: LIBREOFFICE_AVAILABLE,
  isPdftoppmAvailable: PDFTOPPM_AVAILABLE
};
