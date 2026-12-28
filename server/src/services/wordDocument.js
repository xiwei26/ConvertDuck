const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const execFileAsync = promisify(execFile);

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS = 'http://schemas.openxmlformats.org';
const REL = NS + '/officeDocument/2006/relationships';

// Poppler 用换页符分隔页面。没有安装 pdftotext 时，按页读取文本层。
async function editablePages(inputPath, pages) {
  let texts;
  try {
    const { stdout } = await execFileAsync('pdftotext', ['-layout', '-enc', 'UTF-8', inputPath, '-'], {
      maxBuffer: 16 * 1024 * 1024, timeout: 60000, windowsHide: true
    });
    texts = stdout.split('\f');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    texts = [];
    await require('pdf-parse')(new Uint8Array(await fs.readFile(inputPath)), {
      async pagerender(page) {
        const { items } = await page.getTextContent();
        let lastY;
        let text = '';
        for (const item of items) {
          const y = item.transform[5];
          if (lastY !== undefined && Math.abs(lastY - y) > 1) text += '\n';
          text += item.str;
          lastY = y;
        }
        texts[page.pageNumber - 1] = text;
        return '';
      }
    });
  }
  for (let i = 0; i < pages.length; i++) {
    // 混合文档中，没有文字层的页面会保留为整页图片。
    if (texts[i]?.trim()) pages[i].text = texts[i].replace(/\r?\n$/, '');
  }
}

function textParagraphs(text) {
  const safe = text.replace(/[\x00-\x08\x0b-\x0c\x0e-\x1f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return safe.split(/\r?\n/).map(line =>
    '<w:p><w:pPr><w:spacing w:after="0"/></w:pPr><w:r><w:rPr>' +
    '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/><w:sz w:val="20"/>' +
    '</w:rPr><w:t xml:space="preserve">' + line + '</w:t></w:r></w:p>'
  ).join('');
}

// Word 页面采用 twip，DrawingML 使用 EMU。以页面左上角为锚点，避免行高挤出空白页。
function pageDrawing(id, width, height) {
  const extent = `cx="${width * 635}" cy="${height * 635}"`;
  return `<w:r><w:drawing>
    <wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="0"
        behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">
      <wp:simplePos x="0" y="0"/>
      <wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH>
      <wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV>
      <wp:extent ${extent}/><wp:wrapNone/><wp:docPr id="${id}" name="Page ${id}"/>
      <a:graphic><a:graphicData uri="${NS}/drawingml/2006/picture"><pic:pic>
        <pic:nvPicPr><pic:cNvPr id="${id}" name="Page ${id}"/><pic:cNvPicPr/></pic:nvPicPr>
        <pic:blipFill><a:blip r:embed="rId${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
        <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${extent}/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
      </pic:pic></a:graphicData></a:graphic>
    </wp:anchor>
  </w:drawing></w:r>`;
}

function pageXml(page, i, pages) {
  const scale = Math.min(20, 31680 / Math.max(page.width, page.height));
  const width = Math.round(page.width * scale);
  const height = Math.round(page.height * scale);
  const margin = page.file ? 0 : Math.min(720, Math.floor(Math.min(width, height) / 10));
  const section = `<w:sectPr>
    <w:pgSz w:w="${width}" w:h="${height}" w:orient="${width > height ? 'landscape' : 'portrait'}"/>
    <w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="0" w:footer="0" w:gutter="0"/>
  </w:sectPr>`;
  const last = i === pages.length - 1;
  // 非末节的节属性属于该节最后一个段落，末节的节属性直接放到 body 末尾。
  const content = page.file ? '' : textParagraphs(page.text);
  return content + '<w:p><w:pPr><w:spacing w:line="1" w:lineRule="exact" w:after="0"/>' +
    (last ? '' : section) + '</w:pPr>' + (page.file ? pageDrawing(i + 1, width, height) : '') +
    '</w:p>' + (last ? section : '');
}

function addWordParts(zip, pages) {
  const xml = (name, contents) => zip.addBuffer(Buffer.from(XML + contents), name);
  const relationships = entries => `<Relationships xmlns="${NS}/package/2006/relationships">${entries}</Relationships>`;
  xml('[Content_Types].xml', `<Types xmlns="${NS}/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Default Extension="png" ContentType="image/png"/>
    <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  </Types>`);
  xml('_rels/.rels', relationships(`<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/>`));
  xml('word/_rels/document.xml.rels', relationships(pages.map((page, i) => page.file
    ? `<Relationship Id="rId${i + 1}" Type="${REL}/image" Target="media/${page.name}"/>` : '').join('')));
  xml('word/document.xml', `<w:document xmlns:w="${NS}/wordprocessingml/2006/main" xmlns:r="${REL}"
    xmlns:wp="${NS}/drawingml/2006/wordprocessingDrawing" xmlns:a="${NS}/drawingml/2006/main"
    xmlns:pic="${NS}/drawingml/2006/picture"><w:body>${pages.map(pageXml).join('')}</w:body></w:document>`);
}

module.exports = { addWordParts, editablePages };
