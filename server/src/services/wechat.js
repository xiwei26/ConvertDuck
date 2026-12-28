const fs = require('fs');
const axios = require('axios');
const FormData = require('form-data');
const config = require('../config');
const {
  assertImageContentSafe,
  shouldRefreshAccessToken
} = require('../utils/wechatContentSecurity');

let cachedAccessToken = null;
let accessTokenExpiresAt = 0;

function clearAccessTokenCache() {
  cachedAccessToken = null;
  accessTokenExpiresAt = 0;
}

// 调用微信 code2Session 接口，用临时 code 换取 openid。
async function code2Session(code) {
  // Axios 异常会携带请求参数，不能传给通用日志或客户端。
  const failure = (reason) => Object.assign(new Error('微信登录校验失败'), { code: reason });
  const { appid, secret } = config.wx;
  if (!appid?.trim() || !secret?.trim()) throw failure('WECHAT_CONFIG');

  let data;
  try {
    const response = await axios.get('https://api.weixin.qq.com/sns/jscode2session', {
      params: { appid, secret, js_code: code, grant_type: 'authorization_code' },
      timeout: 10000,
      maxRedirects: 0
    });
    data = response.data;
  } catch (error) {
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT' || error.response?.status === 504) {
      throw failure('WECHAT_TIMEOUT');
    }
    if (error.response?.status === 429) throw failure('WECHAT_RATE_LIMIT');
    throw failure('WECHAT_UNAVAILABLE');
  }

  switch (Number(data?.errcode ?? 0)) {
    case 40029:
    case 40163:
      throw failure('WECHAT_CODE_INVALID');
    case 40013:
    case 40125:
    case 40164:
      throw failure('WECHAT_CONFIG');
    case 40226:
      throw failure('WECHAT_BLOCKED');
    case 45011:
      throw failure('WECHAT_RATE_LIMIT');
    case 0:
      if (typeof data?.openid === 'string' && data.openid.trim()) return { openid: data.openid };
      break;
  }
  throw failure('WECHAT_UNAVAILABLE');
}

async function getAccessToken() {
  const now = Date.now();
  if (cachedAccessToken && now < accessTokenExpiresAt) {
    return cachedAccessToken;
  }

  if (!config.wx.appid || !config.wx.secret) {
    const error = new Error('微信服务配置缺失');
    error.status = 500;
    throw error;
  }

  const { data } = await axios.get('https://api.weixin.qq.com/cgi-bin/token', {
    params: {
      grant_type: 'client_credential',
      appid: config.wx.appid,
      secret: config.wx.secret
    },
    timeout: 10000
  });

  if (data.errcode) {
    const error = new Error(data.errmsg || '微信 access_token 获取失败');
    error.status = 502;
    throw error;
  }

  cachedAccessToken = data.access_token;
  accessTokenExpiresAt = now + Math.max(Number(data.expires_in || 7200) - 300, 60) * 1000;
  return cachedAccessToken;
}

async function postImageSecurityCheck(filePath, accessToken) {
  const form = new FormData();
  form.append('media', fs.createReadStream(filePath));

  const { data } = await axios.post(
    'https://api.weixin.qq.com/wxa/img_sec_check',
    form,
    {
      params: { access_token: accessToken },
      headers: form.getHeaders(),
      timeout: 20000,
      maxBodyLength: Infinity,
      maxContentLength: Infinity
    }
  );

  return data;
}

async function checkImageContent(filePath) {
  let accessToken = await getAccessToken();
  let data = await postImageSecurityCheck(filePath, accessToken);

  if (shouldRefreshAccessToken(data)) {
    clearAccessTokenCache();
    accessToken = await getAccessToken();
    data = await postImageSecurityCheck(filePath, accessToken);
  }

  assertImageContentSafe(data);

  if (data && data.errcode) {
    const error = new Error('图片安全检测失败，请重新选择图片');
    error.status = 502;
    throw error;
  }

  return data;
}

async function postMediaSecurityCheck(payload, accessToken) {
  const { data } = await axios.post(
    'https://api.weixin.qq.com/wxa/media_check_async',
    payload,
    {
      params: { access_token: accessToken },
      timeout: 10000
    }
  );

  return data;
}

async function submitMediaContentCheck({ mediaUrl, mediaType, openid, scene = 1, version = 2 }) {
  let accessToken = await getAccessToken();
  const payload = {
    media_url: mediaUrl,
    media_type: mediaType,
    version,
    openid,
    scene
  };
  let data = await postMediaSecurityCheck(payload, accessToken);

  if (shouldRefreshAccessToken(data)) {
    clearAccessTokenCache();
    accessToken = await getAccessToken();
    data = await postMediaSecurityCheck(payload, accessToken);
  }

  if (data && data.errcode) {
    const error = new Error('内容安全检测提交失败，请稍后重试');
    error.status = 502;
    throw error;
  }

  return data;
}

module.exports = {
  code2Session,
  checkImageContent,
  submitMediaContentCheck,
  clearAccessTokenCache
};
