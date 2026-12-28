const BASE_URL = "https://api.xiwei1993.xyz";
const STORAGE_URL = "https://files.xiwei1993.xyz";

// 过期请求晚于重新登录返回时，保留最新的登录凭证。
function invalidateToken(token) {
  if (!token || token !== wx.getStorageSync("token")) return false;
  wx.removeStorageSync("token");
  return true;
}

// 统一请求封装：自动带 token，并处理常见错误。
// silent 为 true 时由调用方统一展示失败反馈。
function request(options) {
  const token = options.skipAuth ? "" : wx.getStorageSync("token");
  const header = {
    "content-type": "application/json"
  };
  if (token) {
    header.Authorization = `Bearer ${token}`;
  }

  const extraHeader = options.header || {};
  Object.keys(extraHeader).forEach((key) => {
    header[key] = extraHeader[key];
  });

  const silent = Boolean(options.silent);

  return new Promise((resolve, reject) => {
    wx.request({
      url: `${BASE_URL}${options.url}`,
      method: options.method || "GET",
      data: options.data || {},
      header,
      ...(options.timeout ? { timeout: options.timeout } : {}),
      success(res) {
        const statusCode = res.statusCode || 0;
        if (statusCode === 401) {
          if (invalidateToken(token) && !silent) {
            wx.showToast({ title: "登录已过期", icon: "none" });
          }
          reject(new Error("UNAUTHORIZED"));
          return;
        }

        if (statusCode < 200 || statusCode >= 300) {
          const message = (res.data && res.data.message) || "请求失败";
          if (!silent) wx.showToast({ title: message, icon: "none" });
          const error = new Error(message);
          error.statusCode = statusCode;
          error.code = res.data && res.data.code;
          reject(error);
          return;
        }

        resolve(res.data);
      },
      fail(error) {
        if (!silent) {
          wx.showToast({ title: "网络异常，请稍后重试", icon: "none" });
        }
        reject(error);
      }
    });
  });
}

// 仅用于业务 API 的认证上传。wx.uploadFile 返回的是 JSON 字符串。
function uploadFile({ url, filePath, formData = {}, timeout = 60000, onTask }) {
  const token = wx.getStorageSync("token");
  if (!token) return Promise.reject(new Error("请先登录后再试"));

  return new Promise((resolve, reject) => {
    const task = wx.uploadFile({
      url: `${BASE_URL}${url}`,
      filePath,
      name: "file",
      formData,
      timeout,
      header: { Authorization: `Bearer ${token}` },
      success(res) {
        if (res.statusCode === 401) {
          invalidateToken(token);
          reject(new Error("UNAUTHORIZED"));
          return;
        }
        try {
          const data = JSON.parse(res.data);
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(data);
          } else {
            const detail = res.statusCode === 400 && data && data.message;
            reject(new Error(detail || "上传失败，请稍后重试"));
          }
        } catch (error) {
          reject(new Error("上传失败，请稍后重试"));
        }
      },
      fail() {
        reject(new Error("网络异常，请稍后重试"));
      }
    });
    if (onTask && task) onTask(task);
  });
}

module.exports = {
  BASE_URL,
  STORAGE_URL,
  uploadFile,
  request
};
