const { request, uploadFile } = require("./request");

let loginPromise = null;
const WX_TIMEOUT = 8000;
const API_TIMEOUT = 15000;
class LoginError extends Error {}

// 即使基础库没有触发回调也释放本次登录，迟到的结果不能写入本地。
function withTimeout(task, ms) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject({ errMsg: "timeout" }), ms);
  });
  return Promise.race([task, deadline]).finally(() => clearTimeout(timer));
}

function isTimeout(error) {
  return error && (error.statusCode === 504 || /timeout|timed out/i.test(error.errMsg));
}

function loginFailure(error) {
  switch (error && error.code) {
    case "WECHAT_CODE_INVALID": return "微信凭证已失效，请重新登录";
    case "WECHAT_TIMEOUT": return "微信登录超时，请重试";
    case "WECHAT_BLOCKED": return "微信暂时限制了本次登录，请稍后重试";
    case "WECHAT_RATE_LIMIT": return "登录太频繁，请稍后重试";
    case "WECHAT_CONFIG": return "微信登录配置异常，请联系管理员";
    case "WECHAT_UNAVAILABLE": return "微信登录服务暂不可用，请稍后重试";
    case "LOGIN_DATABASE": return "用户服务暂不可用，请稍后重试";
  }
  if (isTimeout(error)) return "登录服务响应超时，请稍后重试";
  if (error && error.statusCode === 429) return "登录太频繁，请稍后重试";
  if (error && error.statusCode) return "登录服务异常，请稍后重试";
  if (/domain list|ssl|certificate/i.test(error && error.errMsg)) {
    return "无法安全连接登录服务，请联系管理员";
  }
  return "无法连接登录服务，请检查网络后重试";
}

async function exchangeCode() {
  let result;
  try {
    result = await withTimeout(new Promise((resolve, reject) => {
      wx.login({ timeout: WX_TIMEOUT, success: resolve, fail: reject });
    }), WX_TIMEOUT);
  } catch (error) {
    throw new LoginError(isTimeout(error) ? "获取微信登录凭证超时，请重试" : "微信登录失败，请重试");
  }
  if (!result || !result.code) throw new LoginError("未获取到微信登录凭证，请重试");

  try {
    return await withTimeout(request({
      url: "/api/auth/login",
      method: "POST",
      data: { code: result.code },
      skipAuth: true,
      silent: true,
      timeout: API_TIMEOUT
    }), API_TIMEOUT);
  } catch (error) {
    throw new LoginError(loginFailure(error));
  }
}

// 微信登录：wx.login 换 code，再交给后端签发业务 token。
// 已登录时直接返回，避免重复调用 wx.login。
function login(options = {}) {
  const force = Boolean(options.force);
  const existingToken = getToken();
  if (existingToken && !force) return Promise.resolve({ token: existingToken });

  if (loginPromise) return loginPromise;

  const task = exchangeCode().then((data) => {
    if (loginPromise !== task) throw new LoginError("已取消登录");
    const token = data && (data.token || (data.data && data.data.token));
    if (typeof token !== "string" || !token.trim()) {
      throw new LoginError("登录服务返回异常，请稍后重试");
    }
    try {
      wx.setStorageSync("token", token);
      if (getToken() !== token) throw new Error();
    } catch {
      throw new LoginError("无法保存登录状态，请检查存储空间后重试");
    }
    return data;
  }).finally(() => {
    if (loginPromise === task) loginPromise = null;
  });

  loginPromise = task;
  return task;
}

function getToken() {
  return wx.getStorageSync("token");
}

function logout() {
  loginPromise = null;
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
  LoginError,
  login,
  uploadWithLogin,
  getToken,
  logout
};
