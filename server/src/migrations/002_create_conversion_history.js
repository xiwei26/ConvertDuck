exports.up = async function up(knex) {
  await knex.schema.createTable('conversion_history', (table) => {
    table.increments('id').primary();
    table.integer('user_id').unsigned().notNullable();
    table
      .enu('type', ['image', 'video', 'document', 'audio'])
      .notNullable();
    table.string('source_format', 30).notNullable();
    table.string('target_format', 30).notNullable();
    table.bigInteger('file_size').unsigned().notNullable();
    table.enu('status', ['success', 'failed']).notNullable();
    table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());

    table
      .foreign('user_id')
      .references('id')
      .inTable('users')
      .onDelete('CASCADE');
    table.index(['user_id', 'created_at']);
  });
};

exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('conversion_history');
};
