exports.up = async function up(knex) {
  await knex.schema.createTable('users', (table) => {
    table.increments('id').primary();
    table.string('openid', 128).notNullable().unique();
    table.string('nickname', 100).defaultTo('');
    table.string('avatar_url', 500).defaultTo('');
    table.integer('total_conversions').unsigned().notNullable().defaultTo(0);
    table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    table
      .timestamp('updated_at')
      .notNullable()
      .defaultTo(knex.raw('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'));
  });
};

exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('users');
};
