const fs = require('fs');
const path = require('path');
const ffmpeg = require('fluent-ffmpeg');
const { v4: uuidv4 } = require('uuid');
const config = require('../config');
const { spawn, execSync, execFileSync } = require('child_process');
const { pdfToImage, pdfToWord } = require('./pdfExport');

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
    execFileSync('pdftoppm', ['-v'], { stdio: 'ignore', windowsHide: true });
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
