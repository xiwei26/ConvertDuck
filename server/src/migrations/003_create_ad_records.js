exports.up = async function up(knex) {
  await knex.schema.createTable('ad_records', (table) => {
    table.increments('id').primary();
    table.integer('user_id').unsigned().notNullable();
    table.enu('ad_type', ['banner', 'reward_video']).notNullable();
    table.timestamp('watched_at').notNullable().defaultTo(knex.fn.now());

    table
      .foreign('user_id')
      .references('id')
      .inTable('users')
      .onDelete('CASCADE');
    table.index(['user_id', 'watched_at']);
  });
};

exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('ad_records');
};
