const knex = require('../models/knex');
const config = require('../config');
const storage = require('../services/storage');
const { ONE_DAY } = require('../utils/cleanup');

const DOWNLOAD_TTL_SECONDS = 5 * 60;

// 返回当前登录用户信息。
async function profile(req, res, next) {
  try {
    const user = await knex('users').where({ id: req.user.id }).first();
    // 重建用户表后，原登录凭证中的数字 ID 可能消失或被重新分配。
    if (!user || user.openid !== req.user.openid) {
      return res.status(401).json({ message: '登录已失效，请重新登录' });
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

// 只允许签发当前用户的结果文件，不能通过历史记录读取上传原件或其他用户的对象。
function historyOutput(item, userId) {
  if (item.status !== 'success' || !item.output_key || !item.output_filename) return null;
  const match = /^outputs\/(\d+)\/[\w-]+\.(\w+)$/.exec(item.output_key);
  if (!match || match[1] !== String(userId)) return null;
  const expiresAt = new Date(item.created_at).getTime() + ONE_DAY;
  if (!Number.isFinite(expiresAt)) return null;
  return { format: match[2].toLowerCase(), expiresAt };
}

// 列表只返回需鉴权的下载入口，按需校验对象和签名，避免每次加载都查询十次存储。
async function history(req, res, next) {
  try {
    const rows = await knex('conversion_history')
      .where({ user_id: req.user.id })
      .orderBy('created_at', 'desc')
      .limit(10);

    const api = config.publicBaseUrl.replace(/\/+$/, '');
    res.set('Cache-Control', 'private, no-store');
    return res.json({
      items: rows.map((item) => {
        const output = historyOutput(item, req.user.id);
        const expired = Boolean(output && output.expiresAt <= Date.now());
        return {
          id: item.id,
          type: item.type,
          sourceFormat: item.source_format,
          targetFormat: item.target_format,
          fileSize: item.file_size,
          status: item.status,
          createdAt: item.created_at,
          outputFormat: output?.format || null,
          expired,
          downloadUrl: output && !expired ? `${api}/api/user/history/${item.id}/download` : null
        };
      })
    });
  } catch (error) {
    return next(error);
  }
}

async function historyDownload(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({ message: '无效的历史记录' });
    }
    const item = await knex('conversion_history').where({ id, user_id: req.user.id }).first();
    if (!item) return res.status(404).json({ message: '记录不存在' });
    const output = historyOutput(item, req.user.id);
    const unavailable = () => res.status(410).json({ message: '文件已过期，请重新转换' });
    if (!output || output.expiresAt <= Date.now() || !(await storage.objectExists(item.output_key))) {
      return unavailable();
    }
    // 存储生命周期清理由后台异步执行，链接有效期不能超出记录的下载窗口。
    const remaining = Math.floor((output.expiresAt - Date.now()) / 1000);
    if (remaining < 1) return unavailable();
    const downloadUrl = await storage.getPresignedDownloadUrl(
      item.output_key, Math.min(DOWNLOAD_TTL_SECONDS, remaining), item.output_filename
    );
    res.set('Cache-Control', 'private, no-store');
    return res.json({ downloadUrl, fileName: item.output_filename });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  profile,
  update,
  history,
  historyDownload
};
