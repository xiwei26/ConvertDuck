const Joi = require('joi');
const jwt = require('jsonwebtoken');
const knex = require('../models/knex');
const config = require('../config');
const wechat = require('../services/wechat');

const loginSchema = Joi.object({
  code: Joi.string().required(),
  nickname: Joi.string().allow('', null),
  avatarUrl: Joi.string().allow('', null)
});

// 微信登录：code 换 openid，查找或创建用户，然后签发 JWT。
async function login(req, res, next) {
  try {
    const { value, error } = loginSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ message: error.message });
    }

    const session = await wechat.code2Session(value.code);
    const openid = session.openid;

    let user = await knex('users').where({ openid }).first();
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
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  login
};
