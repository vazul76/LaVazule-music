import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { sanitizeTrack } from './tracks.js';

const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';

const SEARCH_TTL = 10 * 60 * 1000;
const STREAM_TTL = 15 * 60 * 1000;
const SPOTIFY_MAP_TTL = 2 * 60 * 60 * 1000;
const SEARCH_CACHE_LIMIT = 60;
const STREAM_CACHE_LIMIT = 40;
const SPOTIFY_MAP_LIMIT = 96;
const YOUTUBE_PLAYLIST_LIMIT = 500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function cacheGet(map, key, ttl) {
  const hit = map.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  if (hit) map.delete(key);
  return null;
}

function cacheSet(map, key, value, limit = 50) {
  map.delete(key);
  map.set(key, { at: Date.now(), value });
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

function isPermanentYtDlpError(message = '') {
  return /ENOENT|Video unavailable|Private video|This video is unavailable|Unsupported URL|Invalid video|tidak ditemukan|not found|HTTP Error 404|Playlist tidak ditemukan/i.test(
    message,
  );
}

function parseJsonLines(stdout) {
  const out = [];
  for (const line of String(stdout || '').split('\n')) {
    const s = line.trim();
    if (!s.startsWith('{')) continue;
    try {
      out.push(JSON.parse(s));
    } catch {
      // abaikan baris rusak
    }
  }
  return out;
}

export function normalizeYoutubeTrack(t) {
  if (!t || typeof t !== 'object') return null;
  const id = String(t.id || '').trim();
  if (!id || t._type === 'playlist') return null;
  return sanitizeTrack({
    source: 'youtube',
    videoId: id,
    title: t.title || t.fulltitle || 'Unknown',
    artist: t.channel || t.uploader || t.creator || t.artist || 'Unknown',
    album: t.album || '',
    durationSeconds: Number(t.duration) || 0,
  });
}

export function createYtDlp({ config, logger = console }) {
  const maxProcesses = Math.max(1, Number(config.maxYtdlp) || 2);
  let active = 0;
  const waiters = [];
  const searchCache = new Map();
  const streamCache = new Map();
  const spotifyMap = new Map();
  const streamResolving = new Map();
  const spotifyResolving = new Map();

  async function withSlot(task) {
    if (active >= maxProcesses) {
      await new Promise((resolve) => waiters.push(resolve));
    } else {
      active += 1;
    }
    try {
      return await task();
    } finally {
      const next = waiters.shift();
      if (next) next();
      else active -= 1;
    }
  }

  function baseArgs(args) {
    const out = [];
    try {
      // Node yang sedang menjalankan server ini selalu tersedia untuk challenge YouTube.
      if (process.execPath) out.push('--js-runtimes', `node:${process.execPath}`);
    } catch {
      // abaikan
    }
    return [...out, ...args];
  }

  function runRaw(args, { timeoutMs = 30000 } = {}) {
    return new Promise((resolve, reject) => {
      let proc;
      try {
        proc = spawn(config.ytdlpPath, baseArgs(args), { stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (err) {
        reject(err);
        return;
      }
      let stdout = '';
      let stderr = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          proc.kill('SIGKILL');
        } catch {
          // abaikan
        }
        reject(new Error('yt-dlp timeout'));
      }, timeoutMs);

      proc.stdout.on('data', (d) => {
        stdout += d;
      });
      proc.stderr.on('data', (d) => {
        if (stderr.length < 8000) stderr += d;
      });
      proc.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err.code === 'ENOENT') {
          reject(new Error('yt-dlp tidak ditemukan. Install yt-dlp atau atur YTDLP_PATH.'));
        } else {
          reject(err);
        }
      });
      proc.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code !== 0) {
          const lines = stderr
            .split('\n')
            .map((l) => l.replace(/^ERROR:\s*/i, '').trim())
            .filter(Boolean);
          reject(new Error(lines[lines.length - 1] || `yt-dlp exit ${code}`));
          return;
        }
        resolve(stdout);
      });
    });
  }

  async function run(args, opts = {}) {
    return withSlot(() => runRaw(args, opts));
  }

  async function runResilient(args, { timeoutMs = 30000, attempts = 3, label = 'yt-dlp' } = {}) {
    let lastErr;
    for (let i = 0; i < attempts; i += 1) {
      try {
        return await run(args, { timeoutMs });
      } catch (err) {
        lastErr = err;
        const message = err?.message || String(err);
        if (isPermanentYtDlpError(message) || i === attempts - 1) throw err;
        logger.warn?.(`[${label}] percobaan ${i + 1}/${attempts} gagal: ${message}; ulangi...`);
        await sleep(350 * (i + 1));
      }
    }
    throw lastErr;
  }

  // ── Search ────────────────────────────────────────────────────────────────
  async function search(query, { limit = 20 } = {}) {
    const q = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const lim = Math.min(Math.max(1, Number.parseInt(limit, 10) || 20), 30);
    if (!q) return { tracks: [], total: 0 };
    const cacheKey = `${lim}:${q.toLowerCase()}`;
    const cached = cacheGet(searchCache, cacheKey, SEARCH_TTL);
    if (cached) return cached;

    const raw = await runResilient(
      [`ytsearch${lim}:${q}`, '--flat-playlist', '--dump-json', '--no-warnings', '-q'],
      { timeoutMs: 35000, attempts: 2, label: 'search' },
    );
    const tracks = parseJsonLines(raw)
      .map(normalizeYoutubeTrack)
      .filter(Boolean);
    const payload = { tracks, total: tracks.length };
    cacheSet(searchCache, cacheKey, payload, SEARCH_CACHE_LIMIT);
    return payload;
  }

  // ── Import playlist YouTube publik ───────────────────────────────────────
  async function importYoutubePlaylist(playlistUrl, { limit = YOUTUBE_PLAYLIST_LIMIT } = {}) {
    const stdout = await runResilient(
      [
        playlistUrl,
        '--flat-playlist',
        '--dump-json',
        '--no-warnings',
        '--ignore-errors',
        '--playlist-end',
        String(Math.min(Math.max(1, limit), YOUTUBE_PLAYLIST_LIMIT)),
        '-q',
      ],
      { timeoutMs: 90000, attempts: 2, label: 'import-yt' },
    );
    const entries = parseJsonLines(stdout);
    const tracks = entries.map(normalizeYoutubeTrack).filter(Boolean).slice(0, limit);
    if (!tracks.length) {
      throw new Error('Playlist YouTube kosong atau tidak dapat diakses. Pastikan playlist publik.');
    }
    return { tracks, truncated: entries.length >= limit, totalFetched: tracks.length };
  }

  // ── Resolve URL audio langsung ───────────────────────────────────────────
  async function resolveStreamUrl(videoId, { fresh = false, client = null } = {}) {
    if (!fresh) {
      const cached = cacheGet(streamCache, videoId, STREAM_TTL);
      if (cached) return cached;
      const pending = streamResolving.get(videoId);
      if (pending) return pending;
    }
    const task = (async () => {
      const args = [
        `https://www.youtube.com/watch?v=${videoId}`,
        '-f',
        'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio',
        '--get-url',
        '--no-playlist',
        '-q',
        '--no-warnings',
      ];
      if (client) args.push('--extractor-args', `youtube:player_client=${client}`);
      let stdout;
      try {
        stdout = await runResilient(args, { timeoutMs: 30000, attempts: 3, label: 'stream' });
      } catch (err) {
        if (client || isPermanentYtDlpError(err.message)) throw err;
        logger.warn?.(`[stream] resolve default ${videoId} gagal: ${err.message}; coba fallback visionos`);
        stdout = await runResilient(
          [...args, '--extractor-args', 'youtube:player_client=visionos'],
          { timeoutMs: 30000, attempts: 2, label: 'stream' },
        );
      }
      const directUrl = stdout.trim().split('\n').find((l) => /^https?:\/\//.test(l.trim()));
      if (!directUrl) throw new Error('URL stream YouTube tidak ditemukan');
      cacheSet(streamCache, videoId, directUrl.trim(), STREAM_CACHE_LIMIT);
      return directUrl.trim();
    })();
    streamResolving.set(videoId, task);
    try {
      return await task;
    } finally {
      if (streamResolving.get(videoId) === task) streamResolving.delete(videoId);
    }
  }

  // ── Spotify track → YouTube ──────────────────────────────────────────────
  function cleanText(value, max = 160) {
    return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
  }

  function spotifyCacheKey({ spotifyId, title, artist }) {
    const id = cleanText(spotifyId, 100);
    if (id) return `id:${id}`;
    return `q:${cleanText(artist, 80).toLowerCase()}|${cleanText(title, 100).toLowerCase()}`;
  }

  function parsePrintedTrack(stdout) {
    const line = String(stdout || '')
      .trim()
      .split('\n')
      .find((l) => l.trim());
    if (!line) return null;
    const parts = line.split('\t');
    if (parts.length < 4) return null;
    const videoId = parts[0].trim();
    const durationRaw = parts[1].trim();
    const url = parts[parts.length - 1].trim();
    const title = parts.slice(2, parts.length - 1).join('\t').trim();
    if (!/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) return null;
    if (!/^https?:\/\//.test(url)) return null;
    return { videoId, title, duration: Number(durationRaw) || 0, url };
  }

  async function runSearchOnce(query, { client = null } = {}) {
    const args = [
      `ytsearch1:${query.slice(0, 220)}`,
      '-f',
      'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio',
      '--no-playlist',
      '-q',
      '--no-warnings',
      '--print',
      '%(id)s\t%(duration)s\t%(title)s\t%(url)s',
    ];
    if (client) args.push('--extractor-args', `youtube:player_client=${client}`);
    const stdout = await runResilient(args, { timeoutMs: 30000, attempts: 2, label: 'spotify' });
    const parsed = parsePrintedTrack(stdout);
    if (!parsed) throw new Error('Hasil pencarian YouTube kosong');
    return parsed;
  }

  async function runSearchResolve(query) {
    try {
      return await runSearchOnce(query);
    } catch (err) {
      if (isPermanentYtDlpError(err.message)) throw err;
      logger.warn?.(`[spotify] resolve "${query}" gagal: ${err.message}; coba visionos`);
      return runSearchOnce(query, { client: 'visionos' });
    }
  }

  async function resolveSpotifyToYouTube({ title, artist, durationSeconds }) {
    const cleanTitle = cleanText(title, 160);
    const cleanArtist = cleanText(artist, 120);
    const base = `${cleanArtist} ${cleanTitle}`.trim();
    if (!base) throw new Error('Judul lagu Spotify kosong');

    const queries = [];
    if (!/official audio/i.test(base)) queries.push(`${base} official audio`);
    queries.push(base);
    if (cleanTitle) queries.push(`${cleanTitle} audio`);
    const uniqueQueries = [...new Set(queries)].slice(0, 3);

    const targetDuration = Math.max(0, Number(durationSeconds) || 0);
    let best = null;
    let lastErr = null;
    for (let i = 0; i < uniqueQueries.length; i += 1) {
      try {
        const parsed = await runSearchResolve(uniqueQueries[i]);
        const dur = Number(parsed.duration) || 0;
        const diff = targetDuration > 0 && dur > 0 ? Math.abs(dur - targetDuration) : 0;
        const mismatch = targetDuration > 0 && dur > 0 && diff > Math.max(45, targetDuration * 0.45);
        if (mismatch) {
          logger.warn?.(
            `[spotify] durasi "${uniqueQueries[i]}" beda (${dur}s vs ${targetDuration}s), coba query lain`,
          );
          if (!best || diff < best.diff) best = { ...parsed, diff };
          if (i < uniqueQueries.length - 1) continue;
        }
        if (best && best.diff < diff) return best;
        return parsed;
      } catch (err) {
        lastErr = err;
        logger.warn?.(`[spotify] query "${uniqueQueries[i]}" gagal: ${err.message}`);
      }
    }
    if (best) return best;
    throw lastErr || new Error('Gagal mencari lagu di YouTube');
  }

  async function resolveSpotifyTrack({ spotifyId, title, artist, durationSeconds }) {
    const key = spotifyCacheKey({ spotifyId, title, artist });
    const pending = spotifyResolving.get(key);
    if (pending) return pending;

    const task = (async () => {
      const cached = cacheGet(spotifyMap, key, SPOTIFY_MAP_TTL);
      if (cached) {
        try {
          const existingUrl = cacheGet(streamCache, cached.videoId, STREAM_TTL);
          if (!existingUrl) await resolveStreamUrl(cached.videoId);
          return cached;
        } catch (err) {
          logger.warn?.(`[spotify] mapping ${cached.videoId} gagal dipakai ulang: ${err.message}; cari ulang`);
          spotifyMap.delete(key);
        }
      }
      const parsed = await resolveSpotifyToYouTube({ title, artist, durationSeconds });
      const result = {
        videoId: parsed.videoId,
        title: parsed.title || cleanText(title, 160),
        durationSeconds: Math.round(Number(parsed.duration) || Number(durationSeconds) || 0),
        matched: true,
      };
      cacheSet(streamCache, parsed.videoId, parsed.url, STREAM_CACHE_LIMIT);
      cacheSet(spotifyMap, key, result, SPOTIFY_MAP_LIMIT);
      return result;
    })();

    spotifyResolving.set(key, task);
    try {
      return await task;
    } finally {
      if (spotifyResolving.get(key) === task) spotifyResolving.delete(key);
    }
  }

  async function prefetch(videoId) {
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(String(videoId || ''))) return;
    await resolveStreamUrl(videoId);
  }

  // ── Stream proxy (Range + retry + re-resolve) ────────────────────────────
  async function fetchUpstream(url, { range, method = 'GET' }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Upstream timeout')), 20000);
    try {
      return await fetch(url, {
        method,
        redirect: 'follow',
        headers: {
          Range: range,
          'User-Agent': BROWSER_UA,
          Referer: 'https://www.youtube.com/',
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async function proxyStream(req, res, videoId) {
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(String(videoId || ''))) {
      return res.status(400).json({ error: 'Video id tidak valid' });
    }
    const method = req.method === 'HEAD' ? 'HEAD' : 'GET';
    const range = req.headers.range || 'bytes=0-';
    const wantFresh = req.query.fresh === '1' || req.query.retry !== undefined;
    const maxAttempts = 4;

    let directUrl;
    try {
      directUrl = await resolveStreamUrl(videoId, { fresh: wantFresh });
    } catch (err) {
      logger.error?.(`[stream] resolve ${videoId}:`, err.message);
      return res.status(502).json({ error: err.message });
    }

    let upstream = null;
    let lastError = '';
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        upstream = await fetchUpstream(directUrl, { range, method });
      } catch (err) {
        upstream = null;
        lastError = err.message;
        logger.error?.(`[stream] fetch ${videoId} (${attempt + 1}/${maxAttempts}):`, err.message);
        if (attempt < maxAttempts - 1) {
          await sleep(300 * (attempt + 1));
          if (attempt >= 1) {
            try {
              streamCache.delete(videoId);
              directUrl = await resolveStreamUrl(videoId, { fresh: true });
            } catch (resolveErr) {
              logger.error?.(`[stream] re-resolve ${videoId}:`, resolveErr.message);
              lastError = resolveErr.message;
              break;
            }
          }
          continue;
        }
        break;
      }

      if (upstream.status === 403 || upstream.status === 410 || upstream.status === 404) {
        try {
          await upstream.body?.cancel();
        } catch {
          // abaikan
        }
        lastError = `YouTube CDN error (${upstream.status})`;
        logger.warn?.(
          `[stream] upstream ${videoId} HTTP ${upstream.status} (${attempt + 1}/${maxAttempts}), resolve ulang...`,
        );
        upstream = null;
        if (attempt < maxAttempts - 1) {
          try {
            streamCache.delete(videoId);
            directUrl = await resolveStreamUrl(videoId, { fresh: true });
            await sleep(250 * (attempt + 1));
          } catch (resolveErr) {
            logger.error?.(`[stream] re-resolve ${videoId}:`, resolveErr.message);
            lastError = resolveErr.message;
            break;
          }
          continue;
        }
        break;
      }

      if (upstream.status === 429 || upstream.status >= 500) {
        const detail = (await upstream.text().catch(() => '')).slice(0, 200);
        lastError = `YouTube CDN error (${upstream.status})`;
        logger.error?.(`[stream] upstream ${videoId}: HTTP ${upstream.status} ${detail}`);
        upstream = null;
        if (attempt < maxAttempts - 1) {
          await sleep(400 * (attempt + 1));
          continue;
        }
        break;
      }
      break;
    }

    if (!upstream) {
      if (!res.headersSent) return res.status(502).json({ error: lastError || 'Gagal mengambil audio' });
      return undefined;
    }

    if (!upstream.ok) {
      const detail = (await upstream.text().catch(() => '')).slice(0, 200);
      logger.error?.(`[stream] upstream ${videoId}: HTTP ${upstream.status} ${detail}`);
      return res
        .status(upstream.status === 416 ? 416 : 502)
        .json({ error: `YouTube CDN error (${upstream.status})` });
    }

    try {
      res.status(upstream.status);
      res.set('Cache-Control', 'no-store');
      res.set('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
      for (const name of ['content-type', 'content-length', 'content-range', 'last-modified']) {
        const value = upstream.headers.get(name);
        if (value) res.set(name, value);
      }
      if (method === 'HEAD' || !upstream.body) {
        res.end();
        return undefined;
      }
      const nodeStream = Readable.fromWeb(upstream.body);
      nodeStream.on('error', (err) => {
        if (err?.name === 'AbortError') return;
        logger.error?.(`[stream] pipe ${videoId}:`, err.message);
        if (!res.headersSent) res.status(502).json({ error: err.message });
        else res.destroy(err);
      });
      res.on('close', () => {
        if (!res.writableEnded) {
          try {
            nodeStream.destroy();
          } catch {
            // abaikan
          }
        }
      });
      nodeStream.pipe(res);
    } catch (err) {
      logger.error?.(`[stream] ${videoId}:`, err.message);
      if (!res.headersSent) res.status(502).json({ error: err.message });
      else res.destroy(err);
    }
    return undefined;
  }

  return {
    search,
    importYoutubePlaylist,
    resolveStreamUrl,
    resolveSpotifyTrack,
    prefetch,
    proxyStream,
    clearCaches() {
      searchCache.clear();
      streamCache.clear();
      spotifyMap.clear();
    },
    get cacheStats() {
      return {
        search: searchCache.size,
        stream: streamCache.size,
        spotify: spotifyMap.size,
      };
    },
  };
}
