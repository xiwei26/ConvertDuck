const assert = require('node:assert/strict');
const { BASE_URL, STORAGE_URL } = require('../utils/request');
const { createWebpPath } = require('../utils/cache');
const { buildAuthenticatedDownloadOptions } = require('../utils/download');

const apiCalls = [], downloads = [], messages = [], shares = [], saved = [], removed = [];
let expired = false;
let currentPage;
global.Page = page => { currentPage = page; };
global.wx = {
  env: { USER_DATA_PATH: 'wxfile://usr' },
  getStorageSync: () => 'session',
  getSetting: ({success}) => success({authSetting: {'scope.writePhotosAlbum': true}}),
  getFileSystemManager: () => ({unlink({filePath, success}) { removed.push(filePath); success(); }}),
  request({url, header, success}) {
    assert.equal(header.Authorization, 'Bearer session');
    apiCalls.push(url);
    if (url.includes('/api/convert/status/')) {
      return success({statusCode: 200, data: {status: 'completed', progress: 100, result: {fileName:'pages.zip'}}});
    }
    if (expired) return success({statusCode: 410, data: {message: '文件已过期'}});
    success({statusCode: 200, data: {downloadUrl: STORAGE_URL + '/file?signature=' + apiCalls.length}});
  },
  downloadFile({url, header, success, complete}) {
    assert.equal(header.Authorization, '');
    downloads.push(url);
    success({statusCode: 200, tempFilePath: 'http://tmp/result'});
    complete();
  },
  saveImageToPhotosAlbum({filePath,success}) { saved.push(filePath); success(); },
  openDocument() { throw Error('Cannot preview ZIP as an Office document'); },
  showToast({title}) { messages.push(title); },
  shareFileMessage({filePath,fileName}) { shares.push({filePath,fileName}); }
};
require('../pages/result/result');
const resultPage = currentPage;
function mount(def) {
  return { ...def, data: {...def.data}, setData(data){ Object.assign(this.data, data); } };
}
const turn = () => new Promise(resolve => setImmediate(resolve));

async function run() {
  const history = BASE_URL + '/api/user/history/27/download';
  const page = mount(resultPage);
  page.onLoad({type: 'document', format: 'zip', url: encodeURIComponent(history)});
  page.saveFile();
  page.saveFile();
  await turn();
  assert.deepEqual(apiCalls, [history]);
  assert.match(shares[0].fileName, /\.zip$/);
  assert.equal(page.data.saving, false);
  page.saveFile();
  await turn();
  assert.equal(downloads.length, 2);
  assert.notEqual(downloads[0], downloads[1]);

  expired = true;
  page.saveFile();
  await turn();
  assert.equal(downloads.length, 2);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /过期/);
  assert.equal(page.data.saving, false);
  expired = false;
  await assert.rejects(page.resolveDownloadSource(BASE_URL + '.invalid/api/user/history/27/download'));
  assert.equal(buildAuthenticatedDownloadOptions({url: 'https://other.invalid',token: 'session'}).header.Authorization,'');

  const single = mount(resultPage);
  const download = BASE_URL + '/api/convert/download/document%3A20';
  single.onLoad({type:'document',format:'png',url:encodeURIComponent(download)});
  single.onReady();
  await turn();
  assert.equal(apiCalls.at(-1), download + '?redirect=0');
  assert.equal(single.data.filePath, 'http://tmp/result');
  single.saveFile();
  await turn();
  assert.deepEqual(saved,['http://tmp/result']);
  single.onUnload();
  assert.deepEqual(removed,[]);

  const webp = mount(resultPage);
  const path = createWebpPath();
  webp.onLoad({ type:'image', format:'webp', path:encodeURIComponent(path) });
  webp.shareOriginal();
  assert.match(shares.at(-1).fileName, /\.webp$/);
  webp.onUnload();
  assert.deepEqual(removed,[path]);

  const routes = [];
  wx.navigateTo = ({url}) => routes.push(url);
  require('../pages/convert-document/convert-document');
  const doc = mount(currentPage);
  doc.data.targetFormat = 'jpg';
  doc.pollProgress('document:28');
  await turn();
  assert.match(routes[0], /format=zip&/);
  assert.doesNotMatch(routes[0], /signature=/);
  doc.pollProgress('document:29');
  doc.onUnload();
  await turn();
  assert.equal(routes.length, 1);
}
run().then(() => console.log('Result preview, history refresh, ZIP sharing and cleanup OK'))
  .catch(error => { console.error(error); process.exitCode = 1; });
