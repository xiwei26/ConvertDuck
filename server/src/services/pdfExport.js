const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { PDFDocument } = require('pdf-lib');
const { ZipFile } = require('yazl');
const config = require('../config');
const { addWordParts, editablePages } = require('./wordDocument');

const execFileAsync = promisify(execFile);
// 微信 downloadFile 的单次上限为 200 MB，给 ZIP 目录和文档 XML 留出空间。
const MAX_IMAGES_SIZE = 198 * 1024 * 1024;
const TOO_LARGE = '转换结果过大，请先用 PDF 分页工具拆分后再试';

async function readPageSizes(inputPath) {
  const pdf = await PDFDocument.load(await fs.readFile(inputPath), { updateMetadata: false });
  const sizes = pdf.getPages().map((page) => {
    const { width, height } = page.getCropBox();
    if (![width, height].every(n => Number.isFinite(n) && n > 0)) throw new Error('PDF 页面尺寸无效');
    return page.getRotation().angle % 180 ? { width: height, height: width } : { width, height };
  });
  if (!sizes.length) throw new Error('PDF 文件没有可转换的页面');
  return sizes;
}

// 分批渲染，按数字页码核对每张图片，不依赖目录顺序或 Poppler 的补零宽度。
async function renderPages(inputPath, pages, dir, format, onProgress, deadline) {
  const encoding = format === 'jpg' ? ['-jpeg', '-jpegopt', 'quality=90'] : ['-png'];
  const padding = Math.max(3, String(pages.length).length);
  let bytes = 0;
  for (let first = 1; first <= pages.length;) {
    if (pages[first - 1].text) {
      first++;
      continue;
    }
    let last = first;
    while (last < pages.length && last < first + 7 && !pages[last].text) last++;
    const timeout = deadline - Date.now();
    if (timeout < 1) throw new Error(TOO_LARGE);
    const prefix = 'batch' + first;
    const large = pages.slice(first - 1, last).some(p => Math.max(p.width, p.height) * 150 / 72 > 2400);
    await execFileAsync('pdftoppm', [
      ...encoding, '-cropbox', ...(large ? ['-scale-to', '2400'] : ['-r', '150']),
      '-f', String(first), '-l', String(last), inputPath, path.join(dir, prefix)
    ], { timeout, windowsHide: true });

    const rendered = new Map();
    for (const file of await fs.readdir(dir)) {
      if (!file.startsWith(prefix + '-') || !file.endsWith('.' + format)) continue;
      const number = Number(file.slice(prefix.length + 1, -format.length - 1));
      rendered.set(number, path.join(dir, file));
    }
    for (let i = first; i <= last; i++) {
      const file = rendered.get(i);
      if (!file) throw new Error('PDF 页面渲染不完整');
      const { size } = await fs.stat(file);
      if (!size) throw new Error('PDF 页面渲染失败');
      bytes += size;
      if (bytes > MAX_IMAGES_SIZE) throw new Error(TOO_LARGE);
      pages[i - 1].file = file;
      pages[i - 1].name = 'page-' + String(i).padStart(padding, '0') + '.' + format;
    }
    await onProgress?.(10 + Math.round(75 * last / pages.length));
    first = last + 1;
  }
}

async function writeArchive(file, pages, word) {
  const zip = new ZipFile();
  if (word) addWordParts(zip, pages);
  // 图片本身已压缩，逐个从磁盘读取，避免在 Worker 中拼接整份文件。
  zip.on('error', error => zip.outputStream.destroy(error));
  const done = pipeline(zip.outputStream, createWriteStream(file, { flags: 'wx' }));
  for (const page of pages) {
    if (page.file) zip.addFile(page.file, (word ? 'word/media/' : '') + page.name, { compress: false });
  }
  zip.end();
  await done;
  if ((await fs.stat(file)).size > 200 * 1024 * 1024) throw new Error(TOO_LARGE);
}

async function exportPdf(inputPath, format, wordMode, onProgress) {
  const word = format === 'docx';
  // 同一份预算覆盖文字提取和所有渲染批次，给 Worker 的文件上传留出时间。
  const deadline = Date.now() + 145000;
  const dir = await fs.mkdtemp(path.join(config.outputDir, 'convertduck-pdf-'));
  try {
    await onProgress?.(5);
    const pages = await readPageSizes(inputPath);
    await onProgress?.(10);
    if (word && wordMode === 'text') await editablePages(inputPath, pages);
    await renderPages(inputPath, pages, dir, word ? 'png' : format, onProgress, deadline);
    const extension = !word && pages.length > 1 ? 'zip' : format;
    const fileName = randomUUID() + '.' + extension;
    const outputPath = path.join(config.outputDir, fileName);
    let staged = pages[0].file;
    if (word || pages.length > 1) {
      staged = path.join(dir, fileName);
      await writeArchive(staged, pages, word);
    }
    await onProgress?.(100);
    await fs.rename(staged, outputPath);
    return { fileName, outputPath, totalPages: pages.length };
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

function pdfToImage(inputPath, options, onProgress) {
  return exportPdf(inputPath, options.targetFormat === 'jpg' ? 'jpg' : 'png', null, onProgress);
}

function pdfToWord(inputPath, options, onProgress) {
  return exportPdf(inputPath, 'docx', options?.wordMode, onProgress);
}

module.exports = { pdfToImage, pdfToWord };
