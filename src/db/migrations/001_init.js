// Semua waktu disimpan sebagai timestamptz (PostgreSQL native); pg parser mengembalikan epoch ms saat dibaca.
export async function up(knex) {
  await knex.schema.createTable('greenhouses', (t) => {
    t.uuid('id').primary();
    t.string('name', 120).notNullable();
    t.string('location', 180);
    t.string('plant_type', 100);
    t.specificType('area_m2', 'real');
    t.text('description');
    t.timestamp('created_at', { useTz: true }).notNullable();
    t.timestamp('updated_at', { useTz: true }).notNullable();
  });

  await knex.schema.createTable('users', (t) => {
    t.uuid('id').primary();
    t.uuid('greenhouse_id').references('id').inTable('greenhouses').onDelete('SET NULL');
    t.string('name', 120).notNullable();
    t.string('email', 254).notNullable().unique();
    t.string('phone', 20);
    t.string('job_title', 100);
    t.string('role', 20).notNullable().defaultTo('operator'); // admin | operator | viewer
    t.string('password_hash', 100).notNullable();
    t.boolean('is_active').notNullable().defaultTo(true);
    t.timestamp('last_login_at', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable();
    t.timestamp('updated_at', { useTz: true }).notNullable();
  });

  await knex.schema.createTable('devices', (t) => {
    t.uuid('id').primary();
    t.uuid('greenhouse_id').notNullable().references('id').inTable('greenhouses').onDelete('CASCADE');
    t.string('name', 120).notNullable();
    t.string('zone', 80);
    t.string('type', 30).notNullable().defaultTo('controller');
    // Koneksi ThingsBoard diisi pengguna lewat GUI (per perangkat)
    t.string('tb_device_id', 64); // UUID device di ThingsBoard atau ID mock
    t.text('tb_url'); // kosong = memakai TB_URL dari .env
    t.string('tb_username', 254); // akun ThingsBoard untuk membaca telemetri dan mengirim perintah
    t.text('tb_password_enc'); // terenkripsi AES-256-GCM
    t.string('mode', 10).notNullable().defaultTo('manual'); // manual | auto
    t.jsonb('config');
    t.text('notes');
    t.timestamp('created_at', { useTz: true }).notNullable();
    t.timestamp('updated_at', { useTz: true }).notNullable();
    t.index(['greenhouse_id']);
  });

  await knex.schema.createTable('sensors', (t) => {
    t.uuid('id').primary();
    t.uuid('device_id').notNullable().references('id').inTable('devices').onDelete('CASCADE');
    t.string('type', 20).notNullable(); // ph | ec | tds | water_temp | tank_level | other
    t.string('name', 120).notNullable();
    t.string('unit', 20);
    t.string('tb_key', 60);
    t.boolean('is_active').notNullable().defaultTo(true);
    t.timestamp('created_at', { useTz: true }).notNullable();
    t.index(['device_id']);
  });

  await knex.schema.createTable('actuators', (t) => {
    t.uuid('id').primary();
    t.uuid('device_id').notNullable().references('id').inTable('devices').onDelete('CASCADE');
    t.string('name', 120).notNullable();
    t.string('type', 20).notNullable().defaultTo('pump'); // pump | valve | fan | light | other
    t.string('control_key', 60).notNullable(); // dikirim ke Raspberry Pi lewat RPC
    t.string('state', 10).notNullable().defaultTo('off');
    t.timestamp('last_command_at', { useTz: true });
    t.uuid('last_command_by');
    t.boolean('is_active').notNullable().defaultTo(true);
    t.timestamp('created_at', { useTz: true }).notNullable();
    t.unique(['device_id', 'control_key']);
  });

  await knex.schema.createTable('sensor_calibrations', (t) => {
    t.uuid('id').primary();
    t.uuid('sensor_id').notNullable().references('id').inTable('sensors').onDelete('CASCADE');
    t.timestamp('calibrated_at', { useTz: true }).notNullable();
    t.timestamp('due_at', { useTz: true });
    t.string('method', 60);
    t.jsonb('reference_values');
    t.text('notes');
    t.uuid('performed_by');
    t.timestamp('created_at', { useTz: true }).notNullable();
    t.index(['sensor_id']);
  });

  await knex.schema.createTable('alert_rules', (t) => {
    t.uuid('id').primary();
    t.uuid('greenhouse_id').notNullable().references('id').inTable('greenhouses').onDelete('CASCADE');
    t.uuid('device_id').references('id').inTable('devices').onDelete('CASCADE'); // null = semua perangkat
    t.uuid('created_by');
    t.string('name', 120).notNullable();
    t.string('metric', 20).notNullable();
    t.string('operator', 3).notNullable();
    t.specificType('threshold', 'real').notNullable();
    t.string('severity', 10).notNullable().defaultTo('warning');
    t.specificType('cooldown_minutes', 'smallint').notNullable().defaultTo(15);
    t.boolean('is_active').notNullable().defaultTo(true);
    t.timestamp('last_triggered_at', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable();
    t.timestamp('updated_at', { useTz: true }).notNullable();
  });

  await knex.schema.createTable('alert_events', (t) => {
    t.uuid('id').primary();
    t.uuid('greenhouse_id').notNullable().references('id').inTable('greenhouses').onDelete('CASCADE');
    t.uuid('rule_id').references('id').inTable('alert_rules').onDelete('SET NULL');
    t.uuid('device_id').references('id').inTable('devices').onDelete('SET NULL');
    t.string('source', 10).notNullable().defaultTo('sensor'); // sensor | ai
    t.string('metric', 30);
    t.specificType('value', 'real');
    t.specificType('threshold', 'real');
    t.string('severity', 10).notNullable().defaultTo('warning');
    t.string('title', 160).notNullable();
    t.text('message').notNullable();
    t.timestamp('read_at', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable();
    t.index(['greenhouse_id', 'created_at']);
  });

  await knex.schema.createTable('ai_diagnoses', (t) => {
    t.uuid('id').primary();
    t.uuid('greenhouse_id').notNullable().references('id').inTable('greenhouses').onDelete('CASCADE');
    t.uuid('device_id').references('id').inTable('devices').onDelete('SET NULL');
    t.timestamp('captured_at', { useTz: true }).notNullable();
    t.text('image_url');
    t.string('category', 20).notNullable().defaultTo('leaf_health');
    t.string('label', 120).notNullable();
    t.specificType('confidence', 'real'); // 0..1
    t.string('severity', 10).notNullable().defaultTo('none'); // none | low | medium | high
    t.text('details');
    t.text('recommendation');
    t.jsonb('recommended_actions');
    t.string('action_status', 10).notNullable().defaultTo('pending'); // pending | done | dismissed
    t.timestamp('created_at', { useTz: true }).notNullable();
    t.index(['greenhouse_id', 'captured_at']);
  });

  await knex.schema.createTable('growth_records', (t) => {
    t.uuid('id').primary();
    t.uuid('greenhouse_id').notNullable().references('id').inTable('greenhouses').onDelete('CASCADE');
    t.uuid('device_id').references('id').inTable('devices').onDelete('SET NULL');
    t.timestamp('recorded_at', { useTz: true }).notNullable();
    t.specificType('height_cm', 'real');
    t.specificType('leaf_count', 'smallint');
    t.specificType('health_score', 'real'); // 0..100
    t.text('notes');
    t.timestamp('created_at', { useTz: true }).notNullable();
    t.index(['greenhouse_id', 'recorded_at']);
  });

  await knex.schema.createTable('activity_logs', (t) => {
    t.uuid('id').primary();
    t.uuid('greenhouse_id');
    t.uuid('user_id');
    t.string('action', 60).notNullable();
    t.string('entity', 40);
    t.uuid('entity_id');
    t.text('description');
    t.jsonb('meta');
    t.string('ip', 45);
    t.timestamp('created_at', { useTz: true }).notNullable();
    t.index(['greenhouse_id', 'created_at']);
  });
}

export async function down(knex) {
  for (const t of [
    'activity_logs', 'growth_records', 'ai_diagnoses', 'alert_events', 'alert_rules',
    'sensor_calibrations', 'actuators', 'sensors', 'devices', 'users', 'greenhouses',
  ]) {
    await knex.schema.dropTableIfExists(t);
  }
}
