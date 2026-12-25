const { db } = require('./src/config');

const settings = {
  client: 'mysql2',
  connection: db,
  migrations: { directory: './src/migrations' }
};

module.exports = { development: settings, production: settings };
