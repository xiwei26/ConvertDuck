const DOWNLOAD_TIMEOUT_MS = 180000;

function buildAuthenticatedDownloadOptions(options) {
  const token = options.token || "";

  return {
    url: options.url,
    timeout: DOWNLOAD_TIMEOUT_MS,
    header: {
      Authorization: token ? `Bearer ${token}` : ""
    }
  };
}

module.exports = {
  DOWNLOAD_TIMEOUT_MS,
  buildAuthenticatedDownloadOptions
};
