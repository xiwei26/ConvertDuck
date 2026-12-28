const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PDFDocument, degrees, rgb } = require('../server/node_modules/pdf-lib');
const AdmZip = require('../server/node_modules/adm-zip');
const sharp = require('../server/node_modules/sharp');
const config = require('../server/src/config');
const { cleanupTempFiles, ONE_DAY } = require('../server/src/utils/cleanup');
const { convertDocument, isPdftoppmAvailable } = require('../server/src/services/converter');

async function fixture(file, count) {
  const pdf = await PDFDocument.create();
  for (let i = 1; i <= count; i++) {
    const page = pdf.addPage([200, 300]);
    if (i === 2) page.setRotation(degrees(90));
    page.drawRectangle({ x: 15, y: 15, width: 170, height: 270, color: rgb(i / 12, 0.4, 0.7) });
    if (i !== 2) page.drawText('A & B <' + i + '>', { x: 35, y: 150, size: 14 });
  }
  await fs.writeFile(file, await pdf.save({ useObjectStreams: false }));
}

async function run() {
  assert.ok(isPdftoppmAvailable, 'Install Poppler to run the PDF rendering tests');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cd-pdf-test-'));
  const saved = config.outputDir;
  const uploadDir = config.uploadDir;
  config.outputDir = dir;
  config.uploadDir = path.join(dir, 'uploads');
  const input = path.join(dir, 'source.pdf');
  try {
    async function convert(targetFormat, wordMode) {
      const progress = [];
      const result = await convertDocument(input, { sourceFormat: 'pdf', targetFormat, wordMode }, n => progress.push(n));
      assert.equal(progress.at(-1), 100);
      assert.deepEqual(progress, [...progress].sort((a,b) => a - b));
      assert.equal((await fs.readdir(dir)).some(name => name.startsWith('convertduck-pdf-')), false);
      return result;
    }
    await fixture(input, 1);
    for (const format of ['png', 'jpg']) {
      const result = await convert(format);
      assert.equal(path.extname(result.fileName), '.' + format);
      assert.equal((await sharp(result.outputPath).metadata()).format, format === 'jpg' ? 'jpeg' : 'png');
    }

    // 跨过一次批次边界和页码位数变化，检查实际像素顺序。
    await fixture(input, 11);
    for (const format of ['png', 'jpg']) {
      const result = await convert(format);
      assert.match(result.fileName, /\.zip$/);
      const items = new AdmZip(result.outputPath).getEntries();
      assert.equal(items.length, 11);
      for (let i = 0; i < items.length; i++) {
        const entry = items[i];
        assert.equal(entry.entryName, 'page-' + String(i + 1).padStart(3, '0') + '.' + format);
        const img = sharp(entry.getData());
        const meta = await img.metadata();
        assert.equal(meta.format, format === 'jpg' ? 'jpeg' : 'png');
        assert.equal(meta.width > meta.height, i === 1);
        const pixel = await img.extract({ left: 90, top: 90, width: 1, height: 1 }).raw().toBuffer();
        assert.ok(Math.abs(pixel[0] - (i + 1) * 255 / 12) < 5);
      }
    }

    await fixture(input, 3);
    const docx = new AdmZip((await convert('docx')).outputPath);
    const xml = docx.readAsText('word/document.xml');
    const rels = docx.readAsText('word/_rels/document.xml.rels');
    assert.equal(xml.match(/<w:sectPr>/g).length, 3);
    assert.equal(xml.match(/<wp:anchor /g).length, 3);
    assert.match(xml, /w:w="6000" w:h="4000" w:orient="landscape"/);
    for (let i = 1; i <= 3; i++) {
      const name = 'media/page-00' + i + '.png';
      assert.ok(rels.includes('Target="' + name + '"'));
      assert.ok(xml.includes('r:embed="rId' + i + '"'));
      assert.equal((await sharp(docx.readFile('word/' + name)).metadata()).format, 'png');
    }

    const editable = new AdmZip((await convert('docx', 'text')).outputPath);
    const text = editable.readAsText('word/document.xml');
    assert.match(text, /A &amp; B &lt;1&gt;/);
    assert.match(text, /A &amp; B &lt;3&gt;/);
    assert.doesNotMatch(text, /\f/);
    assert.equal(text.match(/<w:sectPr>/g).length, 3);
    assert.ok(editable.getEntry('word/media/page-002.png'), 'scan-only page retained');
    assert.equal(editable.getEntry('word/media/page-001.png'), null);
    const files = await fs.readdir(dir);
    await fs.writeFile(input, 'broken PDF');
    await assert.rejects(() => convert('png'));
    assert.deepEqual(await fs.readdir(dir), files);

    const stale = path.join(dir, 'convertduck-pdf-abcXYZ');
    const active = path.join(dir, 'convertduck-pdf-abc123');
    const unrelated = path.join(dir, 'other-files');
    for (const folder of [stale, active, unrelated]) {
      await fs.mkdir(folder);
      await fs.writeFile(path.join(folder, 'page.png'), 'test');
      const old = new Date(Date.now() - 2 * ONE_DAY);
      if (folder !== active) await fs.utimes(folder, old, old);
    }
    await cleanupTempFiles();
    await assert.rejects(fs.stat(stale), { code: 'ENOENT' });
    for (const folder of [active, unrelated]) await fs.access(path.join(folder, 'page.png'));
  } finally {
    config.outputDir = saved;
    config.uploadDir = uploadDir;
    await fs.rm(dir, { recursive: true, force: true });
  }
}

run().then(() => console.log('PDF images, layout and editable Word exports OK'))
  .catch(e => { console.error(e); process.exitCode = 1; });
