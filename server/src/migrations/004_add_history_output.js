// 旧记录和失败任务没有结果文件。只保存对象键，不持久化有时效的下载签名。
exports.up = async function up(knex) {
  await knex.schema.alterTable('conversion_history', (table) => {
    table.string('output_key', 255).nullable();
    table.string('output_filename', 255).nullable();
  });
};

exports.down = async function down(knex) {
  await knex.schema.alterTable('conversion_history', (table) => {
    table.dropColumns('output_key', 'output_filename');
  });
};
