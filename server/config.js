import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, '..');

/** Muat file .env sederhana tanpa dependency (tidak menimpa env yang sudah ada). */
export function loadDotEnv(file = path.join(PROJECT_ROOT, '.env'), env = process.env) {
  if (!fs.existsSync(file)) return;
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return;
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx < 1) continue;
    const key = line.slice(0, idx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (env[key] === undefined) env[key] = value;
  }
}

function readVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function intEnv(env, key, fallback) {
  const n = Number.parseInt(env[key], 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function floatEnv(env, key, fallback) {
  const raw = env[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

function getOrCreateSecret(dataDir, env) {
  if (env.APP_SECRET && env.APP_SECRET.length >= 16) return env.APP_SECRET;
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, '.secret');
  try {
    if (fs.existsSync(file)) {
      const existing = fs.readFileSync(file, 'utf8').trim();
      if (existing.length >= 16) return existing;
    }
  } catch {
    // lanjut buat baru
  }
  const secret = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(file, secret, { mode: 0o600 });
  } catch {
    // tetap jalan dengan secret in-memory
  }
  return secret;
}

export function loadConfig(env = process.env, { loadEnvFile = true } = {}) {
  if (loadEnvFile) loadDotEnv(path.join(PROJECT_ROOT, '.env'), env);

  const port = intEnv(env, 'PORT', 8787);
  const host = env.HOST || '0.0.0.0';
  const dataDir = path.resolve(PROJECT_ROOT, env.DATA_DIR || 'data');
  const passcode = String(env.APP_PASSCODE || '').trim();
  // AUDIO_DEVICE (kanonik) → AUDIO_DEVICE_SERVER → AUDIO_DEVICE_STB (alias lama).
  // Nilai kosong (mis. override compose) jatuh ke default "auto".
  const audioDevice =
    [env.AUDIO_DEVICE, env.AUDIO_DEVICE_SERVER, env.AUDIO_DEVICE_STB]
      .map((value) => String(value ?? '').trim())
      .find(Boolean) || 'auto';
  const forceServerAudio = env.FORCE_SERVER_AUDIO === '1' || env.FORCE_STB === '1';
  const staticDir = env.STATIC_DIR
    ? path.resolve(env.STATIC_DIR)
    : path.join(PROJECT_ROOT, 'dist');

  return {
    root: PROJECT_ROOT,
    port,
    host,
    dataDir,
    staticDir,
    version: readVersion(),
    passcode,
    secret: getOrCreateSecret(dataDir, env),
    audioDevice,
    ytdlpPath: env.YTDLP_PATH || 'yt-dlp',
    mpvPath: env.MPV_PATH || 'mpv',
    ffmpegPath: env.FFMPEG_PATH || 'ffmpeg',
    maxYtdlp: intEnv(env, 'MAX_YTDLP', 2),
    loudnessEnabled: env.LOUDNESS_NORMALIZATION !== '0',
    loudnessTargetLufs: floatEnv(env, 'LOUDNESS_TARGET_LUFS', -16),
    loudnessTargetPeakDb: floatEnv(env, 'LOUDNESS_TARGET_PEAK_DB', -1.5),
    forceServerAudio,
    // Alias lama; dipakai bila ada kode/konfigurasi lama yang membacanya.
    forceStb: forceServerAudio,
    internalToken: crypto.randomBytes(24).toString('hex'),
    nodeEnv: env.NODE_ENV || 'development',
  };
}
