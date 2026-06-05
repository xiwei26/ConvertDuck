const BASE_URL = "https://api.xiwei1993.xyz";
const STORAGE_URL = "https://files.xiwei1993.xyz";

// 统一请求封装：自动带 token，并处理常见错误。
// options.silent: true 时抑制 401 / 网络异常的 Toast（用于后台静默拉数据）。
function request(options) {
  const token = wx.getStorageSync("token");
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
      success(res) {
        const statusCode = res.statusCode || 0;
        if (statusCode === 401) {
          const currentToken = wx.getStorageSync("token");
          if (token && token === currentToken) {
            wx.removeStorageSync("token");
            if (!silent) {
              wx.showToast({ title: "登录已过期", icon: "none" });
            }
          }
          reject(new Error("UNAUTHORIZED"));
          return;
        }

        if (statusCode < 200 || statusCode >= 300) {
          const message = (res.data && res.data.message) || "请求失败";
          wx.showToast({ title: message, icon: "none" });
          reject(new Error(message));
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

module.exports = {
  BASE_URL,
  STORAGE_URL,
  request
};
