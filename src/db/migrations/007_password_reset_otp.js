export async function up(knex) {
  if (!(await knex.schema.hasColumn('password_reset_tokens', 'attempts'))) {
    await knex.schema.alterTable('password_reset_tokens', (t) => {
      t.specificType('attempts', 'smallint').notNullable().defaultTo(0);
    });
  }
}

export async function down(knex) {
  if (await knex.schema.hasColumn('password_reset_tokens', 'attempts')) {
    await knex.schema.alterTable('password_reset_tokens', (t) => {
      t.dropColumn('attempts');
    });
  }
}
