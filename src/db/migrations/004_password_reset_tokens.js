// Token reset password disimpan dalam bentuk hash, bukan token mentah.
export async function up(knex) {
  if (!(await knex.schema.hasTable('password_reset_tokens'))) {
    await knex.schema.createTable('password_reset_tokens', (t) => {
      t.uuid('id').primary();
      t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.specificType('token_hash', 'char(64)').notNullable().unique();
      t.timestamp('expires_at', { useTz: true }).notNullable();
      t.timestamp('used_at', { useTz: true });
      t.timestamp('created_at', { useTz: true }).notNullable();
      t.index(['user_id']);
      t.index(['expires_at']);
    });
  }
  if (knex.client.config.client === 'pg') {
    await knex.raw('alter table ?? enable row level security', ['password_reset_tokens']);
    await knex.raw(`
      do $$ begin
        if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on table %I.password_reset_tokens from anon', current_schema()); end if;
        if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on table %I.password_reset_tokens from authenticated', current_schema()); end if;
      end $$;
    `);
  }
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('password_reset_tokens');
}
