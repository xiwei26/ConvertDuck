const knex = require('knex');
const config = require('../config');

// 全局 Knex 实例，供控制器和任务处理器复用。
module.exports = knex({
  client: 'mysql2',
  connection: {
    host: config.db.host,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database
  },
  pool: {
    min: 0,
    max: 10
  }
});
