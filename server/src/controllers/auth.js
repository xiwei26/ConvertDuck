const Joi = require('joi');
const jwt = require('jsonwebtoken');
const knex = require('../models/knex');
const config = require('../config');
const wechat = require('../services/wechat');

const loginSchema = Joi.object({
  code: Joi.string().trim().required(),
  nickname: Joi.string().allow('', null),
  avatarUrl: Joi.string().allow('', null)
}).required();

const loginErrors = {
  LOGIN_BAD_REQUEST: [400, '登录请求无效，请重新登录'],
  WECHAT_CODE_INVALID: [400, '微信登录凭证无效，请重新登录'],
  WECHAT_BLOCKED: [403, '微信暂时限制了本次登录，请稍后重试'],
  WECHAT_RATE_LIMIT: [429, '登录太频繁，请稍后重试'],
  WECHAT_CONFIG: [503, '微信登录配置异常，请联系管理员'],
  WECHAT_TIMEOUT: [504, '微信登录超时，请稍后重试'],
  WECHAT_UNAVAILABLE: [502, '微信登录服务暂不可用，请稍后重试'],
  LOGIN_DATABASE: [503, '用户服务暂不可用，请稍后重试'],
  LOGIN_FAILED: [500, '登录失败，请稍后重试']
};

function loginFailure(res, code) {
  const [status, message] = loginErrors[code];
  console.warn('[auth.login]', code);
  return res.status(status).json({ code, message });
}

// 微信登录：code 换 openid，查找或创建用户，然后签发 JWT。
async function login(req, res) {
  res.set('Cache-Control', 'no-store');
  const { value, error } = loginSchema.validate(req.body);
  if (error) return loginFailure(res, 'LOGIN_BAD_REQUEST');

  let openid;
  try {
    ({ openid } = await wechat.code2Session(value.code));
  } catch (err) {
    const code = typeof err?.code === 'string' && Object.hasOwn(loginErrors, err.code)
      ? err.code
      : 'WECHAT_UNAVAILABLE';
    return loginFailure(res, code);
  }

  let user;
  try {
    user = await knex('users').where({ openid }).first();
    if (!user) {
      const [id] = await knex('users').insert({
        openid,
        nickname: value.nickname || '',
        avatar_url: value.avatarUrl || ''
      });
      user = await knex('users').where({ id }).first();
    } else {
      const profileUpdates = {};
      if (value.nickname) profileUpdates.nickname = value.nickname;
      if (value.avatarUrl) profileUpdates.avatar_url = value.avatarUrl;
      if (Object.keys(profileUpdates).length > 0) {
        profileUpdates.updated_at = knex.fn.now();
        await knex('users').where({ id: user.id }).update(profileUpdates);
        user = await knex('users').where({ id: user.id }).first();
      }
    }
    if (!user) return loginFailure(res, 'LOGIN_DATABASE');
  } catch {
    // SQL 异常可能含用户标识及原始查询语句。
    return loginFailure(res, 'LOGIN_DATABASE');
  }

  try {
    const token = jwt.sign(
      { id: user.id, openid: user.openid },
      config.jwtSecret,
      { expiresIn: '7d' }
    );

    return res.json({
      token,
      user: {
        id: user.id,
        openid: user.openid,
        nickname: user.nickname,
        avatarUrl: user.avatar_url,
        totalConversions: user.total_conversions
      }
    });
  } catch {
    return loginFailure(res, 'LOGIN_FAILED');
  }
}

module.exports = {
  login
};
