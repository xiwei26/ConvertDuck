const knex = require('../models/knex');

// 返回当前登录用户信息。
async function profile(req, res, next) {
  try {
    const user = await knex('users').where({ id: req.user.id }).first();
    if (!user) {
      return res.status(404).json({ message: '用户不存在' });
    }

    return res.json({
      id: user.id,
      openid: user.openid,
      nickname: user.nickname,
      avatarUrl: user.avatar_url,
      totalConversions: user.total_conversions,
      createdAt: user.created_at,
      updatedAt: user.updated_at
    });
  } catch (error) {
    return next(error);
  }
}

// 更新当前登录用户的昵称和头像。
async function update(req, res, next) {
  try {
    const { nickname, avatarUrl } = req.body;
    const updates = {};
    if (nickname !== undefined) updates.nickname = nickname;
    if (avatarUrl !== undefined) updates.avatar_url = avatarUrl;
    updates.updated_at = knex.fn.now();

    await knex('users').where({ id: req.user.id }).update(updates);
    const user = await knex('users').where({ id: req.user.id }).first();

    return res.json({
      id: user.id,
      openid: user.openid,
      nickname: user.nickname,
      avatarUrl: user.avatar_url,
      totalConversions: user.total_conversions,
      createdAt: user.created_at,
      updatedAt: user.updated_at
    });
  } catch (error) {
    return next(error);
  }
}

// 返回最近 10 条转换记录。
async function history(req, res, next) {
  try {
    const rows = await knex('conversion_history')
      .where({ user_id: req.user.id })
      .orderBy('created_at', 'desc')
      .limit(10);

    return res.json({
      items: rows.map((item) => ({
        id: item.id,
        type: item.type,
        sourceFormat: item.source_format,
        targetFormat: item.target_format,
        fileSize: item.file_size,
        status: item.status,
        createdAt: item.created_at
      }))
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  profile,
  update,
  history
};
