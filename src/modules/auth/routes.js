import bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { db } from '../../db/knex.js';
import { httpError } from '../../lib/errors.js';
import { dbNow, now } from '../../lib/time.js';
import { logActivity } from '../../lib/activity.js';
import { newId } from '../../lib/ids.js';
import { sendEmail } from '../../services/email.js';
import { env } from '../../config/env.js';
import { decrypt, encrypt } from '../../lib/crypto.js';
import { userWithGreenhouse } from '../users/service.js';

const tags = ['Auth'];
const strictLimit = { rateLimit: { max: 10, timeWindow: '1 minute' } };
const MAX_OTP_ATTEMPTS = 5;
const otpHash = (userId, otp) => createHash('sha256').update(`${userId}:${otp}`).digest('hex');

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
})[char]);

export default async function authRoutes(app) {
  // Registrasi mandiri sengaja tidak disediakan. Akun hanya dibuat oleh admin.

  // Endpoint pengelolaan sesi hanya boleh menggunakan JWT Bearer,
  // bukan API Key.
  const authenticateSession = async (request, reply) => {
    const authorization = request.headers.authorization;

    if (!authorization?.startsWith('Bearer ')) {
      throw httpError(401, 'Autentikasi JWT diperlukan', 'UNAUTHORIZED');
    }

    await app.authenticate(request, reply);

    if (!request.user?.sid) {
      throw httpError(401, 'Sesi JWT tidak valid', 'INVALID_SESSION');
    }
  };

  // FORGOT PASSWORD (OTP 6 digit via email)
  app.post('/auth/forgot-password', {
    config: strictLimit,
    schema: {
      tags,
      summary: 'Minta kode OTP reset password melalui email',
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['email'],
        properties: {
          email: { type: 'string', format: 'email', maxLength: 190 },
        },
      },
    },
  }, async (request) => {
    const email = request.body.email.trim().toLowerCase();

    const user = await db('users')
      .whereRaw('LOWER(email) = ?', [email])
      .where({ is_active: true })
      .first();

    const response = {
      message: 'Jika email terdaftar, kode OTP reset password akan dikirim.',
    };

    if (user) {
      const otp = String(randomInt(100000, 1000000));
      const ms = now();
      const t = new Date(ms);

      await db.transaction(async (trx) => {
        // Hanya satu OTP reset aktif per akun.
        await trx('password_reset_tokens')
          .where({ user_id: user.id })
          .whereNull('used_at')
          .update({ used_at: t });

        await trx('password_reset_tokens').insert({
          id: newId(),
          user_id: user.id,
          token_hash: otpHash(user.id, otp),
          expires_at: new Date(ms + 10 * 60 * 1000),
          attempts: 0,
          created_at: t,
        });
      });

      try {
        const delivery = await sendEmail({
          to: user.email,
          subject: 'Kode OTP Reset Password Tanova',
          text: `Halo ${user.name},\n\nKode OTP reset password Anda adalah: ${otp}\n\nKode ini berlaku selama 10 menit. Jangan bagikan kode ini kepada siapa pun. Jika Anda tidak meminta reset password, abaikan email ini.`,
          html: `<p>Halo ${escapeHtml(user.name)},</p><p>Kami menerima permintaan reset password akun Tanova Anda.</p><p>Kode OTP verifikasi Anda:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:16px 0;">${otp}</p><p>Kode berlaku selama 10 menit. Jika Anda tidak meminta reset password, abaikan email ini.</p>`,
        });

        // OTP hanya dikembalikan untuk pengujian lokal, tidak pernah di production.
        if (!delivery.sent && !env.isProd) {
          response.debug_otp = otp;
        }
      } catch (err) {
        request.log.error({ err }, 'gagal mengirim email OTP reset password');

        if (!env.isProd) {
          response.debug_otp = otp;
        }
      }
    }

    return response;
  });

  // RESET PASSWORD (verifikasi OTP + set password baru)
  app.post('/auth/reset-password', {
    config: strictLimit,
    schema: {
      tags,
      summary: 'Atur password baru menggunakan kode OTP email',
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['email', 'otp', 'new_password'],
        properties: {
          email: { type: 'string', format: 'email', maxLength: 190 },
          otp: { type: 'string', pattern: '^[0-9]{6}$' },
          new_password: { type: 'string', minLength: 8, maxLength: 72 },
        },
      },
    },
  }, async (request) => {
    const email = request.body.email.trim().toLowerCase();
    const otp = request.body.otp.trim();
    const ms = now();
    const t = new Date(ms);

    const result = await db.transaction(async (trx) => {
      const user = await trx('users')
        .whereRaw('LOWER(email) = ?', [email])
        .where({ is_active: true })
        .forUpdate()
        .first();

      if (!user) return null;

      const token = await trx('password_reset_tokens')
        .where({ user_id: user.id })
        .whereNull('used_at')
        .orderBy('created_at', 'desc')
        .forUpdate()
        .first();

      if (!token || Number(token.expires_at) <= ms) {
        return null;
      }

      if (token.token_hash !== otpHash(user.id, otp)) {
        const nextAttempts = Number(token.attempts || 0) + 1;
        await trx('password_reset_tokens')
          .where({ id: token.id })
          .update({
            attempts: nextAttempts,
            ...(nextAttempts >= MAX_OTP_ATTEMPTS ? { used_at: t } : {}),
          });
        return null;
      }

      await trx('users').where({ id: user.id }).update({
        password_hash: await bcrypt.hash(request.body.new_password, 12),
        token_version: Number(user.token_version || 0) + 1,
        updated_at: t,
      });

      // Cabut seluruh sesi yang masih aktif setelah password direset.
      await trx('user_sessions')
        .where({ user_id: user.id })
        .whereNull('revoked_at')
        .update({ revoked_at: t });

      await trx('password_reset_tokens')
        .where({ user_id: user.id })
        .whereNull('used_at')
        .update({ used_at: t });

      return user;
    });

    if (!result) {
      throw httpError(
        400,
        'Kode OTP tidak valid, sudah digunakan, atau kedaluwarsa',
        'INVALID_RESET_OTP',
      );
    }

    await logActivity(request, {
      action: 'auth.reset_password',
      entity: 'user',
      entity_id: result.id,
      description: 'Password direset melalui email',
    });

    return {
      message: 'Password berhasil direset. Silakan login menggunakan password baru.',
    };
  });

  // LOGIN
  app.post('/auth/login', {
    config: strictLimit,
    schema: {
      tags,
      summary: 'Login menggunakan username dan password',
      description: 'Mengembalikan access_token, refresh_token, api_key (header x-api-key untuk akses semua resource milik user), dan profil user.',
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['username', 'password'],
        properties: {
          username: { type: 'string', minLength: 2, maxLength: 80 },
          password: { type: 'string', minLength: 1, maxLength: 72 },
        },
      },
    },
  }, async (request) => {
    const username = request.body.username.trim().toLowerCase();

    const user = await db('users')
      .whereRaw('LOWER(username) = ?', [username])
      .first();

    const valid = user && (
      await bcrypt.compare(request.body.password, user.password_hash)
    );

    if (!valid) {
      throw httpError(
        401,
        'Username atau password salah',
        'INVALID_CREDENTIALS',
      );
    }

    if (!user.is_active) {
      throw httpError(
        403,
        'Akun dinonaktifkan. Hubungi admin.',
        'ACCOUNT_DISABLED',
      );
    }

    const t = dbNow();
    let apiKey;

    if (user.api_key_enc) {
      try {
        apiKey = decrypt(user.api_key_enc);
      } catch {
        // Regenerasi jika kunci enkripsi berubah.
      }
    }

    const userPatch = { last_login_at: t };

    if (!apiKey) {
      apiKey = `tnv_${randomBytes(24).toString('hex')}`;

      userPatch.api_key_hash = createHash('sha256')
        .update(apiKey)
        .digest('hex');

      userPatch.api_key_enc = encrypt(apiKey);
    }

    await db('users')
      .where({ id: user.id })
      .update(userPatch);

    request.auth = user;

    await logActivity(request, {
      action: 'auth.login',
      entity: 'user',
      entity_id: user.id,
      description: `Login ${username}`,
    });

    return {
      ...await app.issueTokens(user),
      api_key: apiKey,
      user: await userWithGreenhouse({
        ...user,
        last_login_at: t,
      }),
    };
  });

  // LOG LOKASI LOGIN (disimpan ke activity_logs tanpa ditampilkan di UI aplikasi)
  app.post('/auth/location', {
    preHandler: [app.authenticate],
    schema: {
      tags,
      summary: 'Simpan log lokasi login ke activity_logs',
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['status'],
        properties: {
          status: { type: 'string', maxLength: 40 },
          latitude: { type: 'number' },
          longitude: { type: 'number' },
          accuracy: { type: 'number' },
          captured_at: { type: 'string', maxLength: 60 },
          error: { type: 'string', maxLength: 300 },
        },
      },
    },
  }, async (request) => {
    await logActivity(request, {
      action: 'auth.location',
      entity: 'user',
      entity_id: request.auth.id,
      description: `Lokasi login (${request.body.status})`,
      meta: { location: request.body },
    });
    return { saved: true };
  });

  // REFRESH TOKEN
  app.post('/auth/refresh', {
    config: strictLimit,
    schema: {
      tags,
      summary: 'Perbarui access token',
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['refresh_token'],
        properties: {
          refresh_token: { type: 'string' },
        },
      },
    },
  }, async (request) => {
    let payload;

    try {
      payload = app.jwt.refresh.verify(request.body.refresh_token);
    } catch {
      throw httpError(
        401,
        'Refresh token tidak valid atau kedaluwarsa',
        'INVALID_REFRESH_TOKEN',
      );
    }

    const user = await db('users')
      .where({ id: payload.sub })
      .first();

    if (
      !user
      || !user.is_active
      || Number(payload.ver ?? 0) !== Number(user.token_version ?? 0)
      || !payload.sid
    ) {
      throw httpError(
        401,
        'Refresh token tidak berlaku. Silakan login kembali.',
        'UNAUTHORIZED',
      );
    }

    const tokenHash = createHash('sha256')
      .update(request.body.refresh_token)
      .digest('hex');

    const ms = now();
    const t = new Date(ms);

    const result = await db.transaction(async (trx) => {
      const session = await trx('user_sessions')
        .where({
          id: payload.sid,
          user_id: user.id,
        })
        .forUpdate()
        .first();

      if (
        !session
        || session.revoked_at
        || Number(session.expires_at) <= ms
        || session.refresh_token_hash !== tokenHash
      ) {
        // Token lama yang dipakai ulang menandakan kemungkinan replay;
        // cabut sesi tersebut.
        if (session && !session.revoked_at) {
          await trx('user_sessions')
            .where({ id: session.id })
            .update({ revoked_at: t });
        }

        return false;
      }

      const next = {
        access_token: app.jwt.sign({
          sub: user.id,
          role: user.role,
          ver: Number(user.token_version ?? 0),
          sid: session.id,
        }),

        refresh_token: app.jwt.refresh.sign({
          sub: user.id,
          role: user.role,
          ver: Number(user.token_version ?? 0),
          sid: session.id,
        }),
      };

      await trx('user_sessions')
        .where({ id: session.id })
        .update({
          refresh_token_hash: createHash('sha256')
            .update(next.refresh_token)
            .digest('hex'),

          expires_at: new Date(Number(
            app.jwt.refresh.decode(next.refresh_token)?.exp || 0,
          ) * 1000),

          last_used_at: t,
        });

      return next;
    });

    if (!result) {
      throw httpError(
        401,
        'Refresh token sudah digunakan, dicabut, atau kedaluwarsa.',
        'INVALID_REFRESH_TOKEN',
      );
    }

    return {
      token_type: 'Bearer',
      ...result,
      expires_in: env.jwt.accessExpires,
    };
  });

  // LOGOUT
  app.post('/auth/logout', {
    onRequest: [authenticateSession],
    schema: {
      tags,
      summary: 'Logout dari sesi/perangkat saat ini',
      security: [{ bearerAuth: [] }],
    },
  }, async (request) => {
    await db('user_sessions')
      .where({
        id: request.user.sid,
        user_id: request.auth.id,
      })
      .whereNull('revoked_at')
      .update({
        revoked_at: dbNow(),
      });

    await logActivity(request, {
      action: 'auth.logout',
      entity: 'user',
      entity_id: request.auth.id,
      description: 'Logout dari sesi saat ini',
    });

    return {
      message: 'Berhasil logout.',
    };
  });

  // LOGOUT ALL
  app.post('/auth/logout-all', {
    onRequest: [authenticateSession],
    schema: {
      tags,
      summary: 'Logout dari seluruh sesi/perangkat',
      security: [{ bearerAuth: [] }],
    },
  }, async (request) => {
    const t = dbNow();

    await db.transaction(async (trx) => {
      await trx('user_sessions')
        .where({ user_id: request.auth.id })
        .whereNull('revoked_at')
        .update({ revoked_at: t });

      await trx('users')
        .where({ id: request.auth.id })
        .update({
          token_version: Number(request.auth.token_version || 0) + 1,
          updated_at: t,
        });
    });

    await logActivity(request, {
      action: 'auth.logout_all',
      entity: 'user',
      entity_id: request.auth.id,
      description: 'Logout dari seluruh perangkat',
    });

    return {
      message: 'Berhasil logout dari seluruh perangkat.',
    };
  });

  // CHANGE PASSWORD
  app.post('/auth/change-password', {
    onRequest: [authenticateSession],
    config: strictLimit,
    schema: {
      tags,
      summary: 'Ganti password akun sendiri',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['current_password', 'new_password'],
        properties: {
          current_password: { type: 'string', minLength: 1, maxLength: 72 },
          new_password: { type: 'string', minLength: 8, maxLength: 72 },
        },
      },
    },
  }, async (request) => {
    const ok = await bcrypt.compare(
      request.body.current_password,
      request.auth.password_hash,
    );

    if (!ok) {
      throw httpError(
        400,
        'Password saat ini salah',
        'WRONG_PASSWORD',
      );
    }

    const t = dbNow();

    await db.transaction(async (trx) => {
      await trx('users')
        .where({ id: request.auth.id })
        .update({
          password_hash: await bcrypt.hash(request.body.new_password, 12),
          token_version: Number(request.auth.token_version || 0) + 1,
          updated_at: t,
        });

      // Cabut seluruh sesi lama setelah password diganti.
      await trx('user_sessions')
        .where({ user_id: request.auth.id })
        .whereNull('revoked_at')
        .update({ revoked_at: t });
    });

    await logActivity(request, {
      action: 'auth.change_password',
      entity: 'user',
      entity_id: request.auth.id,
      description: 'Mengganti password',
    });

    return {
      message: 'Password berhasil diganti. Silakan login kembali pada perangkat lain.',
    };
  });
}