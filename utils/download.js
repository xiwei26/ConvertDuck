const DOWNLOAD_TIMEOUT_MS = 180000;
const { STORAGE_URL } = require("./request");

function buildAuthenticatedDownloadOptions(options) {
  const token = options.token || "";
  const isStorageUrl = options.url && options.url.indexOf(STORAGE_URL) === 0;

  return {
    url: options.url,
    timeout: DOWNLOAD_TIMEOUT_MS,
    header: {
      Authorization: token && !isStorageUrl ? `Bearer ${token}` : ""
    }
  };
}

module.exports = {
  DOWNLOAD_TIMEOUT_MS,
  buildAuthenticatedDownloadOptions
};
