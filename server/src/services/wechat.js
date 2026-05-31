const axios = require('axios');
const config = require('../config');

// 调用微信 code2Session 接口，用临时 code 换取 openid。
async function code2Session(code) {
  const { data } = await axios.get('https://api.weixin.qq.com/sns/jscode2session', {
    params: {
      appid: config.wx.appid,
      secret: config.wx.secret,
      js_code: code,
      grant_type: 'authorization_code'
    },
    timeout: 10000
  });

  if (data.errcode) {
    const error = new Error(data.errmsg || '微信登录失败');
    error.status = 400;
    throw error;
  }

  return data;
}

module.exports = {
  code2Session
};
