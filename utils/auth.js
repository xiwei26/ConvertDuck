const { request, uploadFile } = require("./request");

let loginPromise = null;

// 微信登录：wx.login 换 code，再交给后端签发业务 token。
// 已登录时直接返回，避免重复调用 wx.login。
function login(options = {}) {
  const force = Boolean(options.force);
  const existingToken = getToken();
  if (existingToken && !force) return Promise.resolve({ token: existingToken });

  if (loginPromise) return loginPromise;

  loginPromise = new Promise((resolve, reject) => {
    wx.login({
      success(loginRes) {
        if (!loginRes.code) {
          loginPromise = null;
          reject(new Error("微信登录失败"));
          return;
        }

        request({
          url: "/api/auth/login",
          method: "POST",
          data: { code: loginRes.code }
        })
          .then((data) => {
            const token = data.token || (data.data && data.data.token);
            if (token) {
              wx.setStorageSync("token", token);
            }
            loginPromise = null;
            resolve(data);
          })
          .catch((err) => {
            loginPromise = null;
            reject(err);
          });
      },
      fail(err) {
        loginPromise = null;
        reject(err);
      }
    });
  });

  return loginPromise;
}

function getToken() {
  return wx.getStorageSync("token");
}

function logout() {
  wx.removeStorageSync("token");
  wx.removeStorageSync("userInfo");
}

// 图片检测和视频都走受保护的业务上传接口。请求层已清理 401 对应的旧凭证。
async function uploadWithLogin(options) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await login();
    } catch (error) {
      throw new Error("登录失败，请稍后重试");
    }
    try {
      return await uploadFile(options);
    } catch (error) {
      if (error.message !== "UNAUTHORIZED") throw error;
    }
  }
  throw new Error("登录已过期，请重新登录");
}

module.exports = {
  login,
  uploadWithLogin,
  getToken,
  logout
};
