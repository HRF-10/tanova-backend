# Tanova Backend

Backend API untuk sistem monitoring dan kendali hidroponik **Tanova**, dibangun dengan **Fastify** (Node.js ESM), **PostgreSQL / Supabase** (Knex), **ThingsBoard** sebagai jembatan perangkat IoT, **Gemini API** untuk analisis gambar tanaman, dan **Resend** untuk email pemulihan password.

## 1. Arsitektur Singkat

```text
Frontend / Klien <--REST/SSE--> Backend Fastify (/api/v1) <--REST API--> ThingsBoard <--MQTT--> Perangkat / Simulator
                                      |
                                      +-- PostgreSQL / Supabase (data user, greenhouse, device, log, diagnosis)
                                      +-- Gemini API (analisis foto tanaman)
                                      +-- Resend (email reset password)
```

- **Backend tidak berkomunikasi langsung dengan hardware**, seluruh telemetri, atribut (`SHARED_SCOPE`), dan RPC (`setActuator`, `setConfig`) melewati ThingsBoard.
- **Kredensial ThingsBoard per perangkat** (username, password terenkripsi AES-256-GCM, dan Device ID) dikelola melalui API/GUI, bukan hardcoded untuk satu device di `.env`.
- **Mode tanpa hardware**: tersedia `THINGSBOARD_MOCK=true` di backend, simulator perangkat di `simulator/`, serta ThingsBoard tiruan di `tools/fake-thingsboard.js`.

## 2. Prasyarat & Struktur Folder

- **Node.js** `>= 20`
- **PostgreSQL** atau proyek **Supabase**

```text
src/
  app.js                 # Registrasi plugin Fastify, Swagger (/docs), Console (/console), /health, dan /api/v1
  server.js              # Entry point server & graceful shutdown
  config/                # Konfigurasi env, kontrak perangkat, dan definisi metrik
  db/                    # Koneksi Knex dan migrasi (001 - 006)
  modules/               # Route & service per domain (auth, users, greenhouses, dashboard, devices, actuators, calibrations, telemetry, alerts, ai)
  plugins/               # Plugin autentikasi (JWT & x-api-key)
  scripts/               # gen-secrets, migrate, seed
  services/              # Integrasi ThingsBoard, mock TB, alert engine, Gemini AI, email, kalibrasi, image store
  lib/                   # Helper umum (crypto, dto, pagination, csv, errors, dll.)
simulator/               # Simulator perangkat Tanova Grove 1 (MQTT ke ThingsBoard)
tools/                   # fake-thingsboard.js, check-backend.js, test-calibration.js, skrip uji shell
public/                  # Aset web console (/console)
docs/                    # Dokumentasi teknis lanjutan
```

## 3. Instalasi & Menjalankan (Quick Start)

1. Pasang dependensi:
   ```bash
   npm install
   ```
2. Salin contoh environment dan lengkapi nilainya:
   ```bash
   cp .env.example .env
   ```
3. Buat kunci rahasia (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `CREDENTIAL_ENCRYPTION_KEY`) lalu tempelkan ke `.env`:
   ```bash
   npm run gen-secrets
   ```
4. Isi `DATABASE_URL` di `.env` (lihat [docs/PANDUAN-SUPABASE.md](docs/PANDUAN-SUPABASE.md) untuk Supabase), lalu jalankan migrasi & seed awal:
   ```bash
   npm run migrate
   npm run seed
   ```
   > Catatan: jika `AUTO_MIGRATE=true`, migrasi juga dijalankan otomatis saat server start.
5. Jalankan server:
   ```bash
   npm run dev     # mode development (node --watch)
   # atau
   npm start       # mode production
   ```

Endpoint utilitas setelah server berjalan:
- **Swagger / OpenAPI Docs**: `http://localhost:3000/docs`
- **Web Console**: `http://localhost:3000/console`
- **Health Check**: `http://localhost:3000/health`
- **Base API**: `http://localhost:3000/api/v1`

Akun admin bawaan hasil `npm run seed` menggunakan `SEED_ADMIN_USERNAME` (`admin`) dan `SEED_ADMIN_PASSWORD` (`Admin12345!`). Segera ubah setelah login pertama.

## 4. Konfigurasi Environment (`.env`)

Seluruh variabel tersedia di `.env.example`. Ringkasan per bagian:

| Grup | Variabel Utama | Keterangan |
| --- | --- | --- |
| **Server** | `NODE_ENV`, `PORT`, `HOST`, `CORS_ORIGIN` | Konfigurasi HTTP server & CORS (`*` hanya untuk dev). |
| **Keamanan** | `JWT_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_EXPIRES`, `JWT_REFRESH_EXPIRES`, `CREDENTIAL_ENCRYPTION_KEY` | Token sesi JWT dan kunci enkripsi AES-256-GCM untuk password ThingsBoard perangkat. |
| **Database** | `DATABASE_URL`, `DB_SCHEMA`, `DB_SSL`, `DB_POOL_MAX`, `AUTO_MIGRATE` | Koneksi PostgreSQL/Supabase via Knex (`DB_SCHEMA` bawaan `tanova-be`). |
| **ThingsBoard** | `THINGSBOARD_MOCK`, `TB_URL`, `TB_USERNAME`, `TB_PASSWORD`, `TB_RPC_MODE`, `TB_TIMEOUT_MS`, `TB_KEY_*`, `TDS_FACTOR`, `TELEMETRY_STALE_SECONDS`, `MANUAL_MAX_DURATION` | `THINGSBOARD_MOCK=true` memakai data simulasi internal tanpa ThingsBoard eksternal. |
| **Alert Engine** | `ALERT_ENGINE_ENABLED`, `ALERT_CHECK_INTERVAL_SEC` | Pengecekan ambang batas sensor berkala (notifikasi in-app). |
| **Gemini AI & Upload** | `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_TIMEOUT_MS`, `CAMERA_API_KEY`, `UPLOAD_DIR`, `MAX_UPLOAD_MB` | Analisis gambar tanaman (`gemini-2.5-flash` default) dan unggahan foto kamera ESP32. |
| **Supabase Storage** | `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_BUCKET` | Opsional; jika kosong, foto disimpan lokal di `UPLOAD_DIR` (`./uploads`). |
| **Seed** | `SEED_ADMIN_EMAIL`, `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD` | Kredensial admin awal untuk `npm run seed`. |
| **Email (Resend)** | `EMAIL_API_KEY`, `EMAIL_FROM`, `FRONTEND_URL` | Pengiriman tautan reset password (`/reset-password` di frontend). |

Panduan pengisian lengkap ada di [docs/PANDUAN-ENV.md](docs/PANDUAN-ENV.md).

## 5. Daftar Skrip NPM

| Perintah | Fungsi |
| --- | --- |
| `npm start` | Menjalankan server (`node src/server.js`). |
| `npm run dev` | Menjalankan server dengan auto-reload (`node --watch src/server.js`). |
| `npm run migrate` | Menjalankan migrasi database terbaru. |
| `npm run migrate:rollback` | Rollback batch migrasi terakhir. |
| `npm run seed` | Mengisi data awal (akun admin dan data contoh). |
| `npm run gen-secrets` | Menghasilkan nilai acak untuk secret JWT dan kunci enkripsi. |
| `npm run simulator` | Menjalankan simulator perangkat `simulator/tanova-simulator.js`. |
| `npm run fake-tb` | Menjalankan server ThingsBoard tiruan lokal (`tools/fake-thingsboard.js`). |
| `npm run check` | Menjalankan suite pemeriksaan otomatis backend (`tools/check-backend.js`). |
| `npm run test:calibration` | Menjalankan pengujian logika kalibrasi (`tools/test-calibration.js`). |

## 6. Pengujian & Simulator

### Opsi A: Mock Internal Backend
Set `THINGSBOARD_MOCK=true` di `.env` untuk mengembangkan frontend atau menguji endpoint tanpa ThingsBoard maupun perangkat fisik.

### Opsi B: ThingsBoard Tiruan + Simulator (Tanpa Internet)
1. Terminal 1: `npm run fake-tb`
2. Atur `simulator/.env` (`THINGSBOARD_HOST=localhost`, `THINGSBOARD_TOKEN=SIMTOKEN`), lalu jalankan di Terminal 2:
   ```bash
   npm run simulator
   ```
3. Di `.env` backend, set `THINGSBOARD_MOCK=false` dan `TB_URL=http://localhost:8099`.

### Opsi C: Pemeriksaan Otomatis
Setelah backend dan simulator/ThingsBoard berjalan:
```bash
npm run check -- --device-id=<DEVICE_ID> --tb-user=<EMAIL_TB> --tb-pass=<PASS_TB>
```
Detail skenario uji simulator tersedia di [docs/PANDUAN-UJI-SIMULATOR.md](docs/PANDUAN-UJI-SIMULATOR.md).

## 7. Ringkasan Endpoint API (`/api/v1`)

Dokumentasi skema request/response lengkap tersedia interaktif di `/docs` (Swagger UI).

- **Autentikasi**: sebagian besar endpoint memerlukan `Authorization: Bearer <token>` atau header `x-api-key`. Endpoint `/ai/analyze` juga menerima `x-api-key` kamera (`CAMERA_API_KEY`).
- **Peran (`role`)**:
  - `admin`: akses penuh global (kelola user, greenhouse, perangkat, aturan).
  - `operator`: monitoring, konfigurasi Wi-Fi, kalibrasi, serta kontrol aktuator pada greenhouse yang ditetapkan.
  - `viewer`: monitoring dan konfigurasi Wi-Fi tanpa kontrol aktuator.

| Modul | Endpoint Utama |
| --- | --- |
| **Auth** | `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/logout-all`, `POST /auth/change-password`, `POST /auth/forgot-password`, `POST /auth/reset-password` |
| **Users** | `GET /users/me`, `PATCH /users/me`, `GET /users`, `GET /users/:id`, `POST /users`, `PATCH /users/:id`, `PUT /users/:id/password`, `PUT /users/:id/greenhouses`, `DELETE /users/:id` |
| **Greenhouses** | `GET /greenhouses`, `GET /greenhouses/:id`, `POST /greenhouses`, `PATCH /greenhouses/:id`, `DELETE /greenhouses/:id` |
| **Dashboard** | `GET /dashboard/overview`, `GET /dashboard/stream` (SSE, dukung `?token=`) |
| **Devices** | `GET /devices/summary`, `GET /devices`, `GET /devices/:id`, `POST /devices`, `PATCH /devices/:id`, `DELETE /devices/:id` |
| **Koneksi & Config** | `POST /devices/connection/test`, `POST /devices/:id/connection/test`, `PUT /devices/:id/connection`, `PUT /devices/:id/mode`, `GET/PUT /devices/:id/config`, `GET/PUT /devices/:id/wifi-config` |
| **Sensor & Aktuator** | `POST /devices/:id/sensors`, `PATCH/DELETE /sensors/:id`, `GET /actuators`, `POST /actuators/:id/control`, `POST /devices/:id/actuators`, `PATCH/DELETE /actuators/:id` |
| **Kalibrasi** | `GET /calibrations`, `GET /sensors/:id/calibrations`, `POST /sensors/:id/calibrations` |
| **Telemetri & Log** | `GET /telemetry/history`, `GET /telemetry/export` (CSV), `GET /activity-logs`, `GET /activity-logs/export` (CSV) |
| **Alerts** | `GET/POST /alerts/rules`, `GET/PATCH/DELETE /alerts/rules/:id`, `POST /alerts/evaluate`, `GET /alerts/notifications`, `GET /alerts/notifications/unread-count`, `PATCH /alerts/notifications/:id/read`, `POST /alerts/notifications/read-all`, `DELETE /alerts/notifications/:id`, `DELETE /alerts/notifications` |
| **AI & Growth** | `GET /ai/provider-health`, `GET /ai/provider-logs`, `POST /ai/analyze`, `GET/POST /ai/diagnoses`, `GET /ai/diagnoses/:id`, `PATCH /ai/diagnoses/:id/action`, `GET /ai/recommendations`, `GET/POST /ai/growth`, `GET /ai/prediction` |

## 8. Dokumentasi Lanjutan (`docs/`)

- [docs/PANDUAN-ENV.md](docs/PANDUAN-ENV.md) — Penjelasan detail variabel environment dan JWT.
- [docs/PANDUAN-SUPABASE.md](docs/PANDUAN-SUPABASE.md) — Setup PostgreSQL Supabase, connection string, dan Row Level Security (RLS).
- [docs/PANDUAN-MANAJEMEN-AKUN-GREENHOUSE.md](docs/PANDUAN-MANAJEMEN-AKUN-GREENHOUSE.md) — Hak akses peran dan pemetaan user ke greenhouse.
- [docs/KEAMANAN-JWT-SESSION.md](docs/KEAMANAN-JWT-SESSION.md) — Mekanisme session, refresh token, dan API key.
- [docs/KONTRAK-SERVICE.md](docs/KONTRAK-SERVICE.md) — Kontrak telemetri, shared attributes, dan RPC antara backend dan perangkat.
- [docs/PANDUAN-UJI-SIMULATOR.md](docs/PANDUAN-UJI-SIMULATOR.md) — Panduan uji lengkap menggunakan simulator.

## 9. Catatan Produksi

- Gunakan nilai acak unik untuk `JWT_SECRET`, `JWT_REFRESH_SECRET`, dan `CREDENTIAL_ENCRYPTION_KEY`. Jangan mengubah `CREDENTIAL_ENCRYPTION_KEY` setelah data koneksi perangkat tersimpan.
- Batasi `CORS_ORIGIN` ke domain frontend produksi dan jalankan backend di belakang reverse proxy HTTPS.
- Folder `/uploads` disajikan statis secara publik; aktifkan Supabase Storage (`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_BUCKET`) bila foto perlu disimpan di object storage.
- Pastikan Row Level Security (RLS) pada database Supabase tetap aktif (lihat migrasi `002_supabase_rls.js`).
