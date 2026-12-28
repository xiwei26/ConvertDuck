const DOWNLOAD_TIMEOUT_MS = 180000;
const { BASE_URL } = require("./request");

function buildAuthenticatedDownloadOptions(options) {
  const token = options.token || "";
  const isApiUrl = options.url && options.url.indexOf(BASE_URL + "/") === 0;

  return {
    url: options.url,
    timeout: DOWNLOAD_TIMEOUT_MS,
    header: {
      Authorization: token && isApiUrl ? `Bearer ${token}` : ""
    }
  };
}

module.exports = {
  DOWNLOAD_TIMEOUT_MS,
  buildAuthenticatedDownloadOptions
};
