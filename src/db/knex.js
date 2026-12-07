import knex from 'knex';
import pg from 'pg';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const migrationsDir = path.join(here, 'migrations');

if (!env.db.url) {
  throw new Error('DATABASE_URL belum diisi. Salin connection string dari Supabase (Project Settings > Database) ke file .env');
}

// PostgreSQL mengembalikan bigint (int8) dan timestamptz sebagai teks; ubah keduanya ke epoch/angka JS.
pg.types.setTypeParser(20, (value) => Number(value));
pg.types.setTypeParser(1184, (value) => (value === null ? null : Date.parse(value)));

export const db = knex({
  client: 'pg',
  connection: {
    connectionString: env.db.url,
    // Sertifikat pooler Supabase tidak ada di daftar CA bawaan Node, jadi verifikasi sertifikat dimatikan
    // (koneksi tetap terenkripsi).
    ssl: env.db.ssl ? { rejectUnauthorized: false } : false,
  },
  searchPath: [env.db.schema],
  migrations: { schemaName: env.db.schema },
  pool: { min: 0, max: env.db.poolMax },
});

async function ensureSchema() {
  if (env.db.schema && env.db.schema !== 'public') {
    await db.raw('CREATE SCHEMA IF NOT EXISTS ??', [env.db.schema]);
  }
}

export async function migrateLatest() {
  await ensureSchema();
  return db.migrate.latest({ directory: migrationsDir, loadExtensions: ['.js'], schemaName: env.db.schema });
}

export async function migrateRollback() {
  await ensureSchema();
  return db.migrate.rollback({ directory: migrationsDir, loadExtensions: ['.js'], schemaName: env.db.schema });
}
