const { request } = require("./request");

// 微信登录：wx.login 换 code，再交给后端签发业务 token。
function login() {
  return new Promise((resolve, reject) => {
    wx.login({
      success(loginRes) {
        if (!loginRes.code) {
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
            resolve(data);
          })
          .catch(reject);
      },
      fail: reject
    });
  });
}

function getToken() {
  return wx.getStorageSync("token");
}

function logout() {
  wx.removeStorageSync("token");
  wx.removeStorageSync("userInfo");
}

module.exports = {
  login,
  getToken,
  logout
};
