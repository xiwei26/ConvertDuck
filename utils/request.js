const BASE_URL = "https://api.convertduck.example";

// 统一请求封装：自动带 token，并处理常见错误。
function request(options) {
  const token = wx.getStorageSync("token");

  return new Promise((resolve, reject) => {
    wx.request({
      url: `${BASE_URL}${options.url}`,
      method: options.method || "GET",
      data: options.data || {},
      header: {
        "content-type": "application/json",
        Authorization: token ? `Bearer ${token}` : "",
        ...(options.header || {})
      },
      success(res) {
        const statusCode = res.statusCode || 0;
        if (statusCode === 401) {
          wx.removeStorageSync("token");
          wx.showToast({ title: "登录已过期", icon: "none" });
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
        wx.showToast({ title: "网络异常，请稍后重试", icon: "none" });
        reject(error);
      }
    });
  });
}

module.exports = {
  BASE_URL,
  request
};
