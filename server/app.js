import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { WebSocketServer } from 'ws';
import { createStore } from './store.js';
import { createAuth } from './auth.js';
import { createYtDlp } from './ytdlp.js';
import { MpvOutput } from './mpv.js';
import { createAudioManager, createStaticAudioAdapter } from './audio.js';
import { createImporter } from './import.js';
import { createPlayback } from './playback.js';
import { createLoudnessService } from './loudness.js';

function safeTokenEqual(a, b) {
  const ab = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ab.length !== bb.length) {
    crypto.timingSafeEqual(ab, ab);
    return false;
  }
  return crypto.timingSafeEqual(ab, bb);
}

export function createApplication({ config, logger = console, deps = {} }) {
  const store = deps.store || createStore({ dataDir: config.dataDir, logger });
  const auth = deps.auth || createAuth({ passcode: config.passcode, secret: config.secret });
  const ytdlp = deps.ytdlp || createYtDlp({ config, logger });
  const audio =
    deps.audioManager ||
    deps.audio ||
    (deps.stbAvailable !== undefined && deps.mpv !== undefined
      ? createStaticAudioAdapter({ config, available: deps.stbAvailable })
      : createAudioManager({
          config,
          store,
          logger,
          discover: deps.discoverAudioDevices,
          hasAlsaAccess: deps.hasAlsaAccess,
        }));
  const audioInitial = audio.getState();
  const mpv =
    deps.mpv !== undefined
      ? deps.mpv
      : audioInitial.enabled
        ? new MpvOutput({
            config: { ...config, audioDevice: audioInitial.effectiveDevice || 'null' },
            logger,
          })
        : null;
  const importer = deps.importer || createImporter({ ytdlp, spotifyLogger: logger });
  const loudness =
    deps.loudness !== undefined
      ? deps.loudness
      : config.loudnessEnabled
        ? createLoudnessService({ config, logger })
        : null;
  const playback =
    deps.playback ||
    createPlayback({
      config,
      store,
      ytdlp,
      mpv,
      audio,
      loudness,
      logger,
    });

  const app = express();
  app.disable('x-powered-by');

  // Login rate limit sederhana per IP (in-memory).
  const loginAttempts = new Map();
  const LOGIN_WINDOW_MS = 10 * 60 * 1000;
  const LOGIN_MAX_FAILS = 10;

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('X-Frame-Options', 'SAMEORIGIN');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  // ── Public: health & auth ────────────────────────────────────────────────
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'lavazule-music',
      version: config.version,
      uptime: Math.round(process.uptime()),
      authRequired: auth.required,
      ...playback.capabilities(),
    });
  });

  app.get('/api/auth/status', (req, res) => {
    res.json({ required: auth.required, authenticated: auth.isAuthenticated(req) });
  });

  app.post('/api/auth/login', (req, res) => {
    if (!auth.required) return res.json({ ok: true, authenticated: true, required: false });
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const rec = loginAttempts.get(ip);
    if (rec && rec.resetAt > now && rec.count >= LOGIN_MAX_FAILS) {
      return res.status(429).json({
        error: 'Terlalu banyak percobaan passcode. Coba lagi beberapa menit lagi.',
      });
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (!auth.login(req, res, passcode)) {
      const next = rec && rec.resetAt > now ? rec : { count: 0, resetAt: now + LOGIN_WINDOW_MS };
      next.count += 1;
      loginAttempts.set(ip, next);
      return res.status(401).json({ error: 'Passcode salah.' });
    }
    loginAttempts.delete(ip);
    return res.json({ ok: true, authenticated: true, required: true });
  });

  app.post('/api/auth/logout', (_req, res) => {
    auth.logout(res);
    res.json({ ok: true });
  });

  // ── Auth middleware untuk /api lainnya ───────────────────────────────────
  app.use('/api', (req, res, next) => {
    if (!auth.required) return next();
    if (auth.isAuthenticated(req)) return next();
    // mpv internal stream request membawa key acak per proses
    if (req.path.startsWith('/stream/') && safeTokenEqual(req.query.key, config.internalToken)) {
      return next();
    }
    return res.status(401).json({ error: 'Passcode diperlukan.', code: 'UNAUTHORIZED' });
  });

  // ── Perangkat audio server ───────────────────────────────────────────────
  app.get('/api/audio/devices', (_req, res) => {
    res.json(playback.capabilities());
  });

  app.post('/api/audio/refresh', async (_req, res) => {
    res.json(await playback.refreshAudioDevices());
  });

  // ── Search & stream ──────────────────────────────────────────────────────
  app.get('/api/search', async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 200);
    const limit = Math.min(Math.max(1, Number.parseInt(req.query.limit, 10) || 20), 30);
    if (!q) return res.json({ tracks: [], total: 0 });
    try {
      const result = await ytdlp.search(q, { limit });
      return res.json(result);
    } catch (err) {
      logger.error?.(`[search] "${q}": ${err.message}`);
      return res.status(502).json({ tracks: [], total: 0, error: `Pencarian gagal: ${err.message}` });
    }
  });

  app.get('/api/stream/:videoId', (req, res) => {
    return ytdlp.proxyStream(req, res, req.params.videoId);
  });

  // ── Playlists lokal ──────────────────────────────────────────────────────
  app.get('/api/playlists', (_req, res) => {
    res.json({ playlists: store.listPlaylists() });
  });

  app.post('/api/playlists', (req, res) => {
    const playlist = store.createPlaylist({ name: req.body?.name });
    res.status(201).json({ playlist });
  });

  app.patch('/api/playlists/:id', (req, res) => {
    const patch = {};
    if (req.body && typeof req.body === 'object') {
      if (req.body.name !== undefined) patch.name = req.body.name;
      if (req.body.pinned !== undefined) patch.pinned = req.body.pinned;
      if (req.body.description !== undefined) patch.description = req.body.description;
    }
    const playlist = store.updatePlaylist(req.params.id, patch);
    if (!playlist) return res.status(404).json({ error: 'Playlist tidak ditemukan.' });
    return res.json({ playlist });
  });

  app.delete('/api/playlists/:id', (req, res) => {
    const ok = store.deletePlaylist(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Playlist tidak ditemukan.' });
    return res.json({ ok: true, id: req.params.id });
  });

  app.post('/api/playlists/:id/tracks', (req, res) => {
    const playlist = store.addTrack(req.params.id, req.body?.track ?? req.body);
    if (!playlist) return res.status(404).json({ error: 'Playlist tidak ditemukan.' });
    return res.status(201).json({ playlist });
  });

  app.delete('/api/playlists/:id/tracks/:entryId', (req, res) => {
    const playlist = store.removeTrack(req.params.id, req.params.entryId);
    if (!playlist) return res.status(404).json({ error: 'Playlist tidak ditemukan.' });
    return res.json({ playlist });
  });

  // ── Import playlist publik (YouTube / Spotify tanpa login) ───────────────
  app.post('/api/import', async (req, res) => {
    const url = req.body?.url;
    const requestedName =
      typeof req.body?.name === 'string' ? req.body.name.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    const result = await importer.importFromUrl(url);
    const name = requestedName || result.name || 'Playlist impor';
    const playlist = store.createPlaylist({
      name,
      tracks: result.tracks,
      source: { ...result.source, name: result.name || name },
      coverUrl: result.coverUrl || '',
    });
    res.status(201).json({
      playlist,
      warning: result.warning || null,
      imported: {
        type: result.type,
        count: playlist.tracks.length,
        truncated: Boolean(result.truncated),
      },
    });
  });

  app.post('/api/playlists/:id/refresh', async (req, res) => {
    const existing = store.getPlaylist(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Playlist tidak ditemukan.' });
    if (!existing.source?.url) {
      return res.status(400).json({ error: 'Playlist ini tidak memiliki sumber impor untuk diperbarui.' });
    }
    const result = await importer.importFromUrl(existing.source.url);
    const playlist = store.replaceImport(existing.id, {
      tracks: result.tracks,
      source: {
        ...existing.source,
        ...result.source,
        name: existing.source.name || result.name,
        coverUrl: result.coverUrl || existing.source.coverUrl || '',
      },
      coverUrl: result.coverUrl || existing.coverUrl || '',
    });
    if (!playlist) return res.status(404).json({ error: 'Playlist tidak ditemukan.' });
    return res.json({
      playlist,
      warning: result.warning || null,
      imported: { type: result.type, count: playlist.tracks.length, truncated: Boolean(result.truncated) },
    });
  });

  // ── API 404 ──────────────────────────────────────────────────────────────
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  // ── Static frontend (production build) ──────────────────────────────────
  const indexFile = path.join(config.staticDir, 'index.html');
  const hasStatic = fs.existsSync(indexFile);
  if (hasStatic) {
    app.use(
      express.static(config.staticDir, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path.startsWith('/api')) return next();
      res.set('Cache-Control', 'no-store');
      return res.sendFile(indexFile);
    });
  } else {
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path.startsWith('/api')) return next();
      return res
        .status(503)
        .type('text/plain; charset=utf-8')
        .send(
          'Frontend belum dibuild. Jalankan "npm run build" lalu "npm start", atau gunakan "npm run dev" untuk mode pengembangan.',
        );
    });
  }

  // ── Error handler ───────────────────────────────────────────────────────
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (res.headersSent) {
      try {
        res.destroy();
      } catch {
        // abaikan
      }
      return;
    }
    let status = Number(err.status || err.statusCode) || 500;
    let message = err.message || 'Terjadi kesalahan server.';
    if (err.type === 'entity.parse.failed') {
      status = 400;
      message = 'Body JSON tidak valid.';
    } else if (err.type === 'entity.too.large') {
      status = 413;
      message = 'Body request terlalu besar.';
    }
    if (status >= 500) {
      logger.error?.(`[http] ${req.method} ${req.originalUrl}: ${err.stack || err.message}`);
    }
    res.status(status).json({
      error: message,
      ...(err.code ? { code: err.code } : {}),
    });
  });

  // ── HTTP + WebSocket server ─────────────────────────────────────────────
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    if (!auth.isAuthenticatedHeader(req.headers.cookie)) {
      socket.write(
        'HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: 13\r\n\r\nUnauthorized.',
      );
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    ws.isAlive = true;
    const conn = {
      send(obj) {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
      },
      sendRaw(str) {
        if (ws.readyState === ws.OPEN) ws.send(str);
      },
    };
    const entry = playback.registerClient(conn);
    playback.sendWelcome(entry);

    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.on('message', (data) => {
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        conn.send({ type: 'error', message: 'Pesan WebSocket tidak valid.' });
        return;
      }
      playback.handleMessage(entry, msg).catch((err) => {
        logger.warn?.(`[ws] handleMessage: ${err.message}`);
      });
    });
    ws.on('close', () => {
      playback.unregisterClient(entry);
    });
    ws.on('error', (err) => {
      logger.warn?.(`[ws] ${err.message}`);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        // abaikan
      }
    }
  }, 30000);
  heartbeat.unref?.();

  let stopped = false;

  async function listen(port = config.port, host = config.host) {
    await new Promise((resolve, reject) => {
      const onError = (err) => reject(err);
      server.once('error', onError);
      server.listen(port, host, () => {
        server.off('error', onError);
        resolve();
      });
    });
    const addr = server.address();
    if (addr && typeof addr === 'object') config.port = addr.port;
    return server;
  }

  async function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(heartbeat);
    for (const ws of wss.clients) {
      try {
        ws.terminate();
      } catch {
        // abaikan
      }
    }
    wss.close();
    await playback.shutdown();
    try {
      await mpv?.shutdown?.();
    } catch {
      // abaikan
    }
    await new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  }

  return {
    app,
    server,
    wss,
    components: { store, auth, ytdlp, mpv, importer, playback, audio, loudness },
    get serverAudioAvailable() {
      return Boolean(playback.capabilities().serverAudioAvailable);
    },
    get stbAvailable() {
      return Boolean(playback.capabilities().serverAudioAvailable);
    },
    listen,
    stop,
  };
}
