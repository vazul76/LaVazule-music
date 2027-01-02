import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const CACHE_VERSION = 1;
export const DEFAULT_TARGET_LUFS = -16;
export const DEFAULT_TARGET_PEAK_DB = -1.5;
export const DEFAULT_MAX_BOOST_DB = 12;
export const DEFAULT_MIN_GAIN_DB = -30;
export const DEFAULT_ANALYSIS_TIMEOUT_MS = 180000;

const MAX_STDERR_CHARS = 256000;

function toFiniteNumber(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return NaN;
  if (typeof value === 'string' && value.trim() === '') return NaN;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function finiteNumber(value, fallback) {
  const n = toFiniteNumber(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Hitung gain statis (dB) berdasarkan loudness terukur dan true peak input.
 * Boost dibatasi agar lagu pelan tidak dikerek berlebihan, dan gain selalu
 * dibatasi oleh peak agar tidak clipping.
 */
export function computeGainDb({
  inputLufs,
  inputTruePeak,
  targetLufs = DEFAULT_TARGET_LUFS,
  targetPeakDb = DEFAULT_TARGET_PEAK_DB,
  maxBoostDb = DEFAULT_MAX_BOOST_DB,
  minGainDb = DEFAULT_MIN_GAIN_DB,
} = {}) {
  const lufs = toFiniteNumber(inputLufs);
  const peak = toFiniteNumber(inputTruePeak);
  const targetI = toFiniteNumber(targetLufs);
  const targetTp = toFiniteNumber(targetPeakDb);
  const maxBoost = toFiniteNumber(maxBoostDb);
  const minGain = toFiniteNumber(minGainDb);
  if (
    !Number.isFinite(lufs) ||
    !Number.isFinite(peak) ||
    !Number.isFinite(targetI) ||
    !Number.isFinite(targetTp) ||
    !Number.isFinite(maxBoost) ||
    !Number.isFinite(minGain)
  ) {
    return null;
  }

  const loudnessGain = targetI - lufs;
  const peakGain = targetTp - peak;
  let gain = Math.min(loudnessGain, peakGain, maxBoost);
  gain = Math.max(minGain, gain);
  if (!Number.isFinite(gain)) return null;
  gain = Math.round(gain * 100) / 100;
  if (Math.abs(gain) < 0.01) gain = 0;
  return gain;
}

/** Ambil blok JSON `loudnorm` terakhir dari stderr FFmpeg. */
export function parseLoudnormJson(stderr) {
  const text = String(stderr || '');
  const matches = [...text.matchAll(/\{[^{}]*"input_i"[^{}]*\}/g)];
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    try {
      const parsed = JSON.parse(matches[i][0]);
      const inputLufs = toFiniteNumber(parsed.input_i);
      const inputTruePeak = toFiniteNumber(parsed.input_tp);
      if (!Number.isFinite(inputLufs) || !Number.isFinite(inputTruePeak)) continue;
      const inputLra = finiteNumber(parsed.input_lra, 0);
      return { inputLufs, inputTruePeak, inputLra };
    } catch {
      // coba blok sebelumnya
    }
  }
  return null;
}

function sanitizeEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const inputLufs = toFiniteNumber(entry.inputLufs);
  const inputTruePeak = toFiniteNumber(entry.inputTruePeak);
  const gainDb = toFiniteNumber(entry.gainDb);
  if (!Number.isFinite(inputLufs) || !Number.isFinite(inputTruePeak) || !Number.isFinite(gainDb)) {
    return null;
  }
  return {
    inputLufs,
    inputTruePeak,
    gainDb,
    measuredAt: typeof entry.measuredAt === 'string' ? entry.measuredAt : null,
  };
}

/**
 * Layanan pengukuran loudness + cache persisten per videoId.
 * Analisis memakai FFmpeg loudnorm (print_format=json) terhadap stream internal.
 */
export function createLoudnessService({
  config = {},
  logger = console,
  ffmpegPath,
  targetLufs,
  targetPeakDb,
  maxBoostDb = DEFAULT_MAX_BOOST_DB,
  minGainDb = DEFAULT_MIN_GAIN_DB,
  timeoutMs = DEFAULT_ANALYSIS_TIMEOUT_MS,
  cacheFile,
  spawnFn = spawn,
  now = () => Date.now(),
} = {}) {
  const resolvedTargetLufs = finiteNumber(
    targetLufs,
    finiteNumber(config.loudnessTargetLufs, DEFAULT_TARGET_LUFS),
  );
  const resolvedTargetPeakDb = finiteNumber(
    targetPeakDb,
    finiteNumber(config.loudnessTargetPeakDb, DEFAULT_TARGET_PEAK_DB),
  );
  const resolvedMaxBoostDb = finiteNumber(maxBoostDb, DEFAULT_MAX_BOOST_DB);
  const resolvedMinGainDb = finiteNumber(minGainDb, DEFAULT_MIN_GAIN_DB);
  const resolvedFfmpegPath = ffmpegPath || config.ffmpegPath || 'ffmpeg';
  const resolvedTimeout = finiteNumber(timeoutMs, DEFAULT_ANALYSIS_TIMEOUT_MS);
  const file = cacheFile || (config.dataDir ? path.join(config.dataDir, 'loudness.json') : null);

  let entries = {};
  const inFlight = new Map();
  const activeChildren = new Set();
  let stopped = false;

  function loadCache() {
    if (!file || !fs.existsSync(file)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (
        parsed?.version !== CACHE_VERSION ||
        Number(parsed.targetLufs) !== resolvedTargetLufs ||
        Number(parsed.targetPeakDb) !== resolvedTargetPeakDb
      ) {
        return;
      }
      if (!parsed.entries || typeof parsed.entries !== 'object') return;
      for (const [videoId, raw] of Object.entries(parsed.entries)) {
        if (!videoId) continue;
        const entry = sanitizeEntry(raw);
        if (entry) entries[videoId] = entry;
      }
    } catch (err) {
      logger.warn?.(`[loudness] Gagal membaca cache: ${err.message}`);
      try {
        fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
      } catch {
        // abaikan
      }
    }
  }

  function persist() {
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      const payload = {
        version: CACHE_VERSION,
        targetLufs: resolvedTargetLufs,
        targetPeakDb: resolvedTargetPeakDb,
        entries,
      };
      fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      fs.renameSync(tmp, file);
    } catch (err) {
      logger.warn?.(`[loudness] Gagal menyimpan cache: ${err.message}`);
    }
  }

  loadCache();

  function ffmpegArgs(url) {
    return [
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'info',
      '-i',
      url,
      '-vn',
      '-sn',
      '-dn',
      '-af',
      `loudnorm=I=${resolvedTargetLufs}:TP=${resolvedTargetPeakDb}:LRA=11:print_format=json`,
      '-f',
      'null',
      '-',
    ];
  }

  function measureUrl(url) {
    return new Promise((resolve, reject) => {
      if (stopped) {
        reject(new Error('Layanan loudness sudah dihentikan'));
        return;
      }
      let child;
      try {
        child = spawnFn(resolvedFfmpegPath, ffmpegArgs(url), {
          stdio: ['ignore', 'ignore', 'pipe'],
        });
      } catch (err) {
        reject(new Error(`Gagal menjalankan FFmpeg: ${err.message}`));
        return;
      }
      activeChildren.add(child);
      let stderr = '';
      let settled = false;
      let spawnError = null;
      let timer = null;

      const finish = (err, value) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        activeChildren.delete(child);
        if (err) reject(err);
        else resolve(value);
      };

      timer = setTimeout(() => {
        try {
          child.kill?.('SIGKILL');
        } catch {
          // abaikan
        }
        finish(new Error('Analisis loudness melewati batas waktu'));
      }, resolvedTimeout);
      timer.unref?.();

      child.stderr?.on('data', (chunk) => {
        stderr += chunk.toString();
        if (stderr.length > MAX_STDERR_CHARS) {
          stderr = stderr.slice(-Math.floor(MAX_STDERR_CHARS / 2));
        }
      });
      child.on?.('error', (err) => {
        spawnError = err;
        finish(new Error(`FFmpeg tidak dapat dijalankan: ${err.message}`));
      });
      child.on?.('close', (code, signal) => {
        if (settled) return;
        if (spawnError) return;
        const parsed = parseLoudnormJson(stderr);
        if (code !== 0 && code !== null) {
          const detail = signal ? ` (${signal})` : '';
          finish(new Error(`FFmpeg keluar dengan kode ${code}${detail}`));
          return;
        }
        if (!parsed) {
          finish(new Error('Keluaran loudnorm FFmpeg tidak ditemukan'));
          return;
        }
        const gainDb = computeGainDb({
          ...parsed,
          targetLufs: resolvedTargetLufs,
          targetPeakDb: resolvedTargetPeakDb,
          maxBoostDb: resolvedMaxBoostDb,
          minGainDb: resolvedMinGainDb,
        });
        if (gainDb === null) {
          finish(new Error('Nilai loudness dari FFmpeg tidak valid'));
          return;
        }
        finish(null, { ...parsed, gainDb });
      });
    });
  }

  function analyze(videoId, url) {
    const id = String(videoId || '').trim();
    if (!id) return Promise.reject(new Error('videoId kosong'));
    if (entries[id]) return Promise.resolve({ ...entries[id] });
    if (inFlight.has(id)) return inFlight.get(id);
    if (!url) return Promise.reject(new Error('URL stream kosong'));

    const task = (async () => {
      const measured = await measureUrl(url);
      const entry = {
        inputLufs: measured.inputLufs,
        inputTruePeak: measured.inputTruePeak,
        gainDb: measured.gainDb,
        measuredAt: new Date(now()).toISOString(),
      };
      entries[id] = entry;
      persist();
      return { ...entry };
    })();
    inFlight.set(id, task);
    return task.finally(() => {
      if (inFlight.get(id) === task) inFlight.delete(id);
    });
  }

  function getEntry(videoId) {
    const entry = entries[String(videoId || '')];
    return entry ? { ...entry } : null;
  }

  function stats() {
    return {
      cached: Object.keys(entries).length,
      inFlight: inFlight.size,
      targetLufs: resolvedTargetLufs,
      targetPeakDb: resolvedTargetPeakDb,
    };
  }

  function shutdown() {
    stopped = true;
    for (const child of activeChildren) {
      try {
        child.kill?.('SIGKILL');
      } catch {
        // abaikan
      }
    }
    activeChildren.clear();
  }

  return {
    analyze,
    getEntry,
    getGainDb: (videoId) => getEntry(videoId)?.gainDb ?? null,
    stats,
    shutdown,
    targetLufs: resolvedTargetLufs,
    targetPeakDb: resolvedTargetPeakDb,
    cacheFile: file,
  };
}
