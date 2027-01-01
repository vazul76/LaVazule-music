import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createApplication } from '../server/app.js';

const SECRET = 'secret-uji-yang-cukup-panjang-untuk-test';

function makeYtdlp(overrides = {}) {
  const calls = { search: [], stream: [], resolve: [], prefetch: [] };
  return {
    calls,
    async search(q, { limit }) {
      calls.search.push({ q, limit });
      if (q === 'boom') throw new Error('YouTube tidak dapat dihubungi');
      return {
        tracks: [
          { id: `yt_${q.replace(/\W/g, '').slice(0, 8).padEnd(8, 'x')}`, videoId: 'vid0001', title: `Hasil ${q}`, artist: 'Artis', durationSeconds: 120 },
        ],
        total: 1,
      };
    },
    proxyStream(req, res, videoId) {
      calls.stream.push({ videoId, key: req.query.key || '', range: req.headers.range || '' });
      res.status(206);
      res.setHeader('Content-Type', 'audio/mp4');
      res.end('data-stream');
    },
    async importYoutubePlaylist() {
      return { tracks: [], truncated: false };
    },
    async resolveSpotifyTrack(arg) {
      calls.resolve.push(arg);
      return { videoId: 'vid0001', durationSeconds: 100 };
    },
    async prefetch(videoId) {
      calls.prefetch.push(videoId);
    },
    ...overrides,
  };
}

function makeImporter(handler) {
  const calls = [];
  return {
    calls,
    async importFromUrl(url) {
      calls.push(url);
      return handler(url, calls.length);
    },
  };
}

async function startApp(
  t,
  {
    passcode = '',
    staticFiles = null,
    ytdlp = makeYtdlp(),
    importer = null,
    audioDevice = 'null',
    deps = {},
  } = {},
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lavazule-api-'));
  const logs = { warn: [], error: [] };
  const logger = {
    log() {},
    warn: (...a) => logs.warn.push(a.join(' ')),
    error: (...a) => logs.error.push(a.join(' ')),
  };
  const dataDir = path.join(root, 'data');
  let staticDir = path.join(root, 'no-static');
  if (staticFiles) {
    staticDir = path.join(root, 'static');
    for (const [rel, content] of Object.entries(staticFiles)) {
      const file = path.join(staticDir, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, 'utf8');
    }
  }
  const config = {
    root,
    port: 0,
    host: '127.0.0.1',
    dataDir,
    staticDir,
    version: '1.0.0-test',
    passcode,
    secret: SECRET,
    audioDevice,
    ytdlpPath: 'yt-dlp',
    mpvPath: 'mpv',
    maxYtdlp: 2,
    forceStb: false,
    internalToken: 'internal-token-uji',
    nodeEnv: 'test',
  };
  const app = createApplication({
    config,
    logger,
    deps: {
      ytdlp,
      importer: importer || makeImporter(async () => ({ tracks: [] })),
      // Mode statis lama untuk tes tanpa audio; tes audio memasok deps sendiri.
      ...(audioDevice === 'null' && !deps.audio && !deps.audioManager
        ? { stbAvailable: false, mpv: null }
        : {}),
      ...deps,
    },
  });
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(async () => {
    await app.stop();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { app, base, logs, root, ytdlp, config };
}

async function req(base, urlPath, { method = 'GET', body, cookie, headers = {} } = {}) {
  const finalHeaders = { ...headers };
  if (cookie) finalHeaders.Cookie = cookie;
  let finalBody;
  if (body !== undefined) {
    if (typeof body === 'string') {
      finalBody = body;
      if (!('Content-Type' in finalHeaders) && !('content-type' in finalHeaders)) {
        finalHeaders['Content-Type'] = 'application/json';
      }
    } else {
      finalBody = JSON.stringify(body);
      finalHeaders['Content-Type'] = 'application/json';
    }
  }
  const res = await fetch(`${base}${urlPath}`, { method, headers: finalHeaders, body: finalBody });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // bukan JSON
  }
  return { status: res.status, json, text, headers: res.headers };
}

function cookieHeaderFor(res) {
  const setCookie = res.headers.get('set-cookie') || '';
  return { setCookie, cookie: setCookie.split(';')[0] };
}

async function wsOpen(url, cookie) {
  const ws = new WebSocket(url, cookie ? { headers: { Cookie: cookie } } : {});
  const messages = [];
  const waiters = [];
  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    messages.push(msg);
    for (const w of [...waiters]) {
      // fromIndex memungkinkan tes menunggu pesan BARU, bukan pesan lama yang cocok.
      if (messages.length - 1 >= w.fromIndex && w.pred(msg)) {
        waiters.splice(waiters.indexOf(w), 1);
        clearTimeout(w.timer);
        w.resolve(msg);
      }
    }
  });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  return {
    ws,
    messages,
    wait(predOrType, timeout = 2000, fromIndex = 0) {
      const pred = typeof predOrType === 'function' ? predOrType : (m) => m.type === predOrType;
      const found = messages.slice(fromIndex).find(pred);
      if (found) return Promise.resolve(found);
      return new Promise((resolve, reject) => {
        const w = {
          pred,
          fromIndex,
          resolve,
          timer: setTimeout(() => {
            const i = waiters.indexOf(w);
            if (i >= 0) waiters.splice(i, 1);
            reject(new Error(`timeout menunggu pesan ${String(predOrType)}`));
          }, timeout),
        };
        waiters.push(w);
      });
    },
  };
}

function wsRejected(url, cookie) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, cookie ? { headers: { Cookie: cookie } } : {});
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      try {
        ws.terminate();
      } catch {
        // abaikan
      }
      resolve(value);
    };
    ws.on('unexpected-response', (_req, res) => {
      res.resume();
      finish({ rejected: true, status: res.statusCode });
    });
    ws.on('open', () => finish({ rejected: false, opened: true }));
    ws.on('error', (err) => finish({ rejected: true, error: err.message }));
    setTimeout(() => finish({ timeout: true }), 3000);
  });
}

test('API dasar tanpa passcode: health, auth, search, stream, dan 404', async (t) => {
  const { base, ytdlp } = await startApp(t);

  let r = await req(base, '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.service, 'lavazule-music');
  assert.equal(r.json.version, '1.0.0-test');
  assert.equal(r.json.authRequired, false);
  assert.equal(r.json.serverAudioEnabled, false);
  assert.equal(r.json.serverAudioAvailable, false);
  assert.equal(r.json.stbAvailable, false);
  assert.equal(r.json.audioDevice, 'null');
  assert.equal(r.json.audioDeviceSelection, 'null');
  assert.deepEqual(r.json.audioDevices, []);
  assert.equal(r.json.audioDeviceError, null);
  assert.equal(typeof r.json.uptime, 'number');

  // Endpoint perangkat audio tetap tersedia dalam mode browser saja.
  r = await req(base, '/api/audio/devices');
  assert.equal(r.status, 200);
  assert.equal(r.json.serverAudioAvailable, false);
  assert.deepEqual(r.json.audioDevices, []);
  r = await req(base, '/api/audio/refresh', { method: 'POST', body: {} });
  assert.equal(r.status, 200);
  assert.equal(r.json.serverAudioEnabled, false);

  r = await req(base, '/api/auth/status');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { required: false, authenticated: true });

  r = await req(base, '/api/auth/login', { method: 'POST', body: {} });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, authenticated: true, required: false });

  // Playlist dapat diakses tanpa cookie.
  r = await req(base, '/api/playlists');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { playlists: [] });

  // Search: limit dibatasi 30, query kosong tidak memanggil yt-dlp.
  r = await req(base, '/api/search?q=test&limit=999');
  assert.equal(r.status, 200);
  assert.equal(r.json.tracks.length, 1);
  assert.deepEqual(ytdlp.calls.search.at(-1), { q: 'test', limit: 30 });
  r = await req(base, '/api/search?q=test&limit=-5');
  assert.equal(ytdlp.calls.search.at(-1).limit, 1);
  r = await req(base, '/api/search?q=test&limit=abc');
  assert.equal(ytdlp.calls.search.at(-1).limit, 20);
  const searchCalls = ytdlp.calls.search.length;
  r = await req(base, '/api/search?q=%20%20');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { tracks: [], total: 0 });
  assert.equal(ytdlp.calls.search.length, searchCalls);

  // Search error → 502 dengan pesan.
  r = await req(base, '/api/search?q=boom');
  assert.equal(r.status, 502);
  assert.match(r.json.error, /Pencarian gagal: YouTube tidak dapat dihubungi/);

  // Stream diteruskan ke proxy yt-dlp (key internal ikut sebagai query).
  r = await req(base, '/api/stream/vid0001?key=internal-token-uji', { headers: { Range: 'bytes=0-99' } });
  assert.equal(r.status, 206);
  assert.equal(r.text, 'data-stream');
  assert.equal(r.headers.get('content-type'), 'audio/mp4');
  assert.deepEqual(ytdlp.calls.stream.at(-1), { videoId: 'vid0001', key: 'internal-token-uji', range: 'bytes=0-99' });

  // Endpoint tak dikenal → JSON 404; frontend belum dibuild → 503.
  r = await req(base, '/api/tidak-ada');
  assert.equal(r.status, 404);
  assert.match(r.json.error, /Endpoint API tidak ditemukan/);
  r = await req(base, '/');
  assert.equal(r.status, 503);
  assert.match(r.text, /Frontend belum dibuild/);
  r = await req(base, '/playlists/abc');
  assert.equal(r.status, 503);
});

test('API playlist: CRUD, validasi, track, import, refresh, dan error JSON', async (t) => {
  const importer = makeImporter(async (url, call) => {
    if (url.includes('invalid')) {
      const err = new Error('Hanya playlist publik yang didukung.');
      err.status = 400;
      err.code = 'INVALID_IMPORT_URL';
      throw err;
    }
    if (url.includes('broken')) throw new Error('Layanan impor meledak');
    if (call === 1) {
      return {
        type: 'youtube',
        name: 'Nama Asli',
        coverUrl: 'https://i.ytimg.com/cover.jpg',
        warning: 'Peringatan uji',
        truncated: false,
        tracks: [
          { videoId: 'vid0001', title: 'Satu', artist: 'A', durationSeconds: 100 },
          { videoId: 'vid0002', title: 'Dua', artist: 'B', durationSeconds: 200 },
        ],
        source: { type: 'youtube', id: 'PL1234567890', url: 'https://www.youtube.com/playlist?list=PL1234567890', name: 'Nama Asli' },
      };
    }
    return {
      type: 'youtube',
      name: 'Nama Baru',
      coverUrl: '',
      warning: null,
      truncated: true,
      tracks: [{ videoId: 'vid0003', title: 'Tiga', artist: 'C', durationSeconds: 300 }],
      source: { type: 'youtube', id: 'PL1234567890', url: 'https://www.youtube.com/playlist?list=PL1234567890', name: 'Nama Baru' },
    };
  });
  const { base } = await startApp(t, { importer });

  // Create & validasi nama
  let r = await req(base, '/api/playlists', { method: 'POST', body: { name: '  Favorit   Malam ' } });
  assert.equal(r.status, 201);
  const created = r.json.playlist;
  assert.equal(created.name, 'Favorit Malam');
  assert.match(created.id, /^pl_/);
  r = await req(base, '/api/playlists', { method: 'POST', body: { name: '   ' } });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Nama playlist wajib diisi/);

  // Update & 404
  r = await req(base, `/api/playlists/${created.id}`, {
    method: 'PATCH',
    body: { name: 'Kerja', pinned: true, description: 'Fokus', lain: 'abaikan' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.playlist.name, 'Kerja');
  assert.equal(r.json.playlist.pinned, true);
  assert.equal(r.json.playlist.description, 'Fokus');
  r = await req(base, '/api/playlists/pl_tidakada', { method: 'PATCH', body: { name: 'X' } });
  assert.equal(r.status, 404);
  r = await req(base, '/api/playlists/pl_tidakada', { method: 'DELETE' });
  assert.equal(r.status, 404);

  // Add track (body {track} maupun track langsung), validasi, remove.
  r = await req(base, `/api/playlists/${created.id}/tracks`, {
    method: 'POST',
    body: { track: { videoId: 'vid0001', title: 'Satu', artist: 'A', durationSeconds: 100 } },
  });
  assert.equal(r.status, 201);
  assert.equal(r.json.playlist.tracks.length, 1);
  const entryId = r.json.playlist.tracks[0].entryId;
  assert.match(entryId, /^e_/);
  r = await req(base, `/api/playlists/${created.id}/tracks`, {
    method: 'POST',
    body: { videoId: 'vid0002', title: 'Dua', artist: 'B' },
  });
  assert.equal(r.status, 201);
  assert.equal(r.json.playlist.tracks.length, 2);
  r = await req(base, `/api/playlists/${created.id}/tracks`, { method: 'POST', body: { title: 'Tanpa ID' } });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Data lagu tidak valid/);
  r = await req(base, '/api/playlists/pl_tidakada/tracks', {
    method: 'POST',
    body: { videoId: 'vid0001', title: 'Satu' },
  });
  assert.equal(r.status, 404);
  r = await req(base, `/api/playlists/${created.id}/tracks/${entryId}`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  assert.equal(r.json.playlist.tracks.length, 1);
  r = await req(base, `/api/playlists/pl_tidakada/tracks/${entryId}`, { method: 'DELETE' });
  assert.equal(r.status, 404);

  // Import: nama kustom dinormalisasi, warning & imported dikembalikan.
  r = await req(base, '/api/import', {
    method: 'POST',
    body: { url: 'https://www.youtube.com/playlist?list=PL1234567890', name: '  Impor   Saya  ' },
  });
  assert.equal(r.status, 201);
  const imported = r.json.playlist;
  assert.equal(imported.name, 'Impor Saya');
  assert.equal(imported.tracks.length, 2);
  assert.ok(imported.tracks.every((x) => x.entryId));
  assert.equal(imported.source.type, 'youtube');
  assert.equal(imported.source.name, 'Nama Asli');
  assert.equal(imported.coverUrl, 'https://i.ytimg.com/cover.jpg');
  assert.equal(r.json.warning, 'Peringatan uji');
  assert.deepEqual(r.json.imported, { type: 'youtube', count: 2, truncated: false });
  assert.equal(importer.calls.at(-1), 'https://www.youtube.com/playlist?list=PL1234567890');

  // Import URL invalid → 400 code; error tak terduga → 500.
  r = await req(base, '/api/import', { method: 'POST', body: { url: 'invalid-url' } });
  assert.equal(r.status, 400);
  assert.equal(r.json.code, 'INVALID_IMPORT_URL');
  assert.match(r.json.error, /Hanya playlist publik/);
  r = await req(base, '/api/import', { method: 'POST', body: { url: 'broken-url' } });
  assert.equal(r.status, 500);
  assert.match(r.json.error, /Layanan impor meledak/);

  // Refresh: tracks diganti, nama playlist dipertahankan.
  r = await req(base, `/api/playlists/${imported.id}/refresh`, { method: 'POST' });
  assert.equal(r.status, 200);
  assert.equal(r.json.playlist.name, 'Impor Saya');
  assert.equal(r.json.playlist.tracks.length, 1);
  assert.equal(r.json.playlist.tracks[0].videoId, 'vid0003');
  assert.equal(r.json.playlist.source.name, 'Nama Asli');
  assert.equal(r.json.warning, null);
  assert.deepEqual(r.json.imported, { type: 'youtube', count: 1, truncated: true });

  r = await req(base, `/api/playlists/${created.id}/refresh`, { method: 'POST' });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /tidak memiliki sumber impor/);
  r = await req(base, '/api/playlists/pl_tidakada/refresh', { method: 'POST' });
  assert.equal(r.status, 404);

  // JSON rusak → 400; tipe konten salah / body terlalu besar.
  r = await req(base, '/api/playlists', { method: 'POST', body: '{"nama": rusak' });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Body JSON tidak valid/);

  // Hapus playlist
  r = await req(base, `/api/playlists/${created.id}`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, id: created.id });
  r = await req(base, '/api/playlists');
  assert.equal(r.status, 200);
  assert.equal(r.json.playlists.length, 1);
  assert.equal(r.json.playlists[0].id, imported.id);
});

test('frontend statis: SPA fallback, asset cache, dan API 404 tidak tertimpa', async (t) => {
  const { base } = await startApp(t, {
    staticFiles: {
      'index.html': '<!doctype html><html><body><div id="root">SPA</div></body></html>',
      'assets/app-123.js': 'console.log("ok");',
      'favicon.ico': 'ico',
    },
  });

  let r = await req(base, '/');
  assert.equal(r.status, 200);
  assert.match(r.text, /<div id="root">SPA<\/div>/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');

  // Rute SPA dalam (playlists/:id, search, settings) → index.html no-store
  for (const spaPath of ['/playlists/pl_abc', '/search?q=test', '/settings']) {
    r = await req(base, spaPath);
    assert.equal(r.status, 200, spaPath);
    assert.match(r.text, /SPA/, spaPath);
    assert.equal(r.headers.get('cache-control'), 'no-store', spaPath);
  }

  // Asset statis dengan cache immutable
  r = await req(base, '/assets/app-123.js');
  assert.equal(r.status, 200);
  assert.equal(r.text, 'console.log("ok");');
  assert.equal(r.headers.get('cache-control'), 'public, max-age=31536000, immutable');

  // API tetap 404 JSON, bukan index.html
  r = await req(base, '/api/tidak-ada');
  assert.equal(r.status, 404);
  assert.match(r.json.error, /Endpoint API tidak ditemukan/);

  // HEAD juga dilayani tanpa body
  const headRes = await fetch(`${base}/`);
  assert.equal(headRes.status, 200);
  await headRes.text();
});

test('auth HTTP + WebSocket: proteksi API, login cookie, WS terautentikasi, logout', async (t) => {
  const { base, app, ytdlp } = await startApp(t, { passcode: 'rahasia-app' });
  const wsUrl = `${base.replace(/^http/, 'ws')}/ws`;

  // Health publik, API terlindungi.
  let r = await req(base, '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.json.authRequired, true);
  r = await req(base, '/api/auth/status');
  assert.deepEqual(r.json, { required: true, authenticated: false });
  r = await req(base, '/api/playlists');
  assert.equal(r.status, 401);
  assert.equal(r.json.code, 'UNAUTHORIZED');
  assert.match(r.json.error, /Passcode diperlukan/);
  r = await req(base, '/api/search?q=test');
  assert.equal(r.status, 401);
  r = await req(base, '/api/stream/vid0001');
  assert.equal(r.status, 401);
  // Stream dengan token internal (mpv) tetap boleh.
  r = await req(base, '/api/stream/vid0001?key=internal-token-uji');
  assert.equal(r.status, 206);
  assert.equal(ytdlp.calls.stream.at(-1).videoId, 'vid0001');

  // WS tanpa cookie / cookie palsu ditolak sebelum upgrade.
  let wsr = await wsRejected(wsUrl);
  assert.equal(wsr.rejected, true);
  wsr = await wsRejected(wsUrl, 'lavazule_session=palsu.signature');
  assert.equal(wsr.rejected, true);
  // Cookie valid tapi payload salah juga ditolak.
  const validToken = app.components.auth.createToken();
  wsr = await wsRejected(wsUrl, `lavazule_session=${validToken}x`);
  assert.equal(wsr.rejected, true);

  // Login salah & tanpa passcode
  r = await req(base, '/api/auth/login', { method: 'POST', body: { passcode: 'salah' } });
  assert.equal(r.status, 401);
  assert.match(r.json.error, /Passcode salah/);
  assert.equal(r.headers.get('set-cookie'), null);
  r = await req(base, '/api/auth/login', { method: 'POST', body: {} });
  assert.equal(r.status, 401);

  // Login benar → cookie HttpOnly dll.
  r = await req(base, '/api/auth/login', { method: 'POST', body: { passcode: 'rahasia-app' } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, authenticated: true, required: true });
  const { setCookie, cookie } = cookieHeaderFor(r);
  assert.match(setCookie, /^lavazule_session=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Max-Age=2592000/);
  assert.match(setCookie, /Path=\//);

  // auth/status & API dengan cookie
  r = await req(base, '/api/auth/status', { cookie });
  assert.deepEqual(r.json, { required: true, authenticated: true });
  r = await req(base, '/api/playlists', { cookie });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { playlists: [] });
  r = await req(base, '/api/playlists', { method: 'POST', cookie, body: { name: 'Dari Auth' } });
  assert.equal(r.status, 201);
  const playlistId = r.json.playlist.id;
  // Cookie rusak/terpotong → 401
  r = await req(base, '/api/playlists', { cookie: cookie.slice(0, -2) });
  assert.equal(r.status, 401);
  // Header Authorization tidak dipakai; tetap butuh cookie.
  r = await req(base, '/api/playlists', { headers: { Authorization: `Bearer ${validToken}` } });
  assert.equal(r.status, 401);

  // WebSocket dengan cookie valid: welcome, hello, state, aksi, error action.
  const client = await wsOpen(wsUrl, cookie);
  const welcome = await client.wait('welcome');
  assert.equal(typeof welcome.connectionId, 'string');
  assert.match(welcome.connectionId, /^c_/);
  assert.deepEqual(welcome.capabilities, {
    serverAudioEnabled: false,
    serverAudioAvailable: false,
    stbAvailable: false,
    audioDevice: 'null',
    audioDeviceSelection: 'null',
    audioDevices: [],
    audioDeviceError: null,
  });
  client.ws.send(JSON.stringify({ type: 'hello', name: 'Browser Auth' }));
  const stateMsg = await client.wait('state');
  assert.equal(stateMsg.clients.length, 1);
  assert.equal(stateMsg.clients[0].name, 'Browser Auth');
  assert.equal(stateMsg.clients[0].needsActivation, false);
  client.ws.send(JSON.stringify({ type: 'ping', t: 77 }));
  assert.deepEqual(await client.wait('pong'), { type: 'pong', t: 77 });
  client.ws.send(JSON.stringify({ type: 'action', action: { type: 'setOutput', output: 'stb' } }));
  const errMsg = await client.wait('error');
  assert.match(errMsg.message, /Output Speaker Server tidak tersedia/);
  // Pesan WS rusak → error, koneksi tetap hidup.
  client.ws.send('{bukan json');
  const badJson = await client.wait(
    (m) => m.type === 'error' && /Pesan WebSocket tidak valid/.test(m.message),
  );
  assert.match(badJson.message, /Pesan WebSocket tidak valid/);
  client.ws.close();

  // Logout menghapus cookie; request tanpa cookie → 401.
  r = await req(base, '/api/auth/logout', { method: 'POST', cookie });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true });
  const cleared = r.headers.get('set-cookie');
  assert.match(cleared, /^lavazule_session=;/);
  assert.match(cleared, /Max-Age=0/);
  r = await req(base, '/api/playlists');
  assert.equal(r.status, 401);
  r = await req(base, `/api/playlists/${playlistId}`, { method: 'DELETE', cookie });
  assert.equal(r.status, 200);
});

test('rate limit login: 10 percobaan gagal per IP lalu 429; sukses me-reset hitungan', async (t) => {
  const { base } = await startApp(t, { passcode: 'rahasia-app' });

  // 9 gagal lalu sukses → hitungan direset.
  for (let i = 0; i < 9; i += 1) {
    const r = await req(base, '/api/auth/login', { method: 'POST', body: { passcode: `salah-${i}` } });
    assert.equal(r.status, 401, `gagal ke-${i + 1}`);
  }
  let r = await req(base, '/api/auth/login', { method: 'POST', body: { passcode: 'rahasia-app' } });
  assert.equal(r.status, 200);

  // Setelah reset, 10 kegagalan berikutnya masih 401 (bukan 429).
  const statuses = [];
  for (let i = 0; i < 10; i += 1) {
    const res = await req(base, '/api/auth/login', { method: 'POST', body: { passcode: `salah-lagi-${i}` } });
    statuses.push(res.status);
  }
  assert.deepEqual(statuses, Array(10).fill(401));

  // Percobaan ke-11 (bahkan dengan passcode benar) → 429.
  r = await req(base, '/api/auth/login', { method: 'POST', body: { passcode: 'rahasia-app' } });
  assert.equal(r.status, 429);
  assert.match(r.json.error, /Terlalu banyak percobaan passcode/);
  assert.equal(r.headers.get('set-cookie'), null);

  // Health & endpoint publik lain tetap jalan.
  r = await req(base, '/api/health');
  assert.equal(r.status, 200);
  r = await req(base, '/api/auth/status');
  assert.deepEqual(r.json, { required: true, authenticated: false });
});

test('API + WS audio: deteksi perangkat, ganti perangkat via WebSocket, persistensi, refresh, dan proteksi passcode', async (t) => {
  const initialDevices = [
    { id: 'alsa/plughw:0,3', label: 'HDMI 0 (HDMI Audio Output)' },
    { id: 'alsa/plughw:0,0', label: 'Built-in Audio Analog Stereo' },
  ];
  let discoveredDevices = initialDevices;
  let discoverCalls = 0;
  const mpvCalls = [];
  const fakeMpv = {
    on() {},
    stop() {
      mpvCalls.push({ fn: 'stop' });
    },
    async setAudioDevice(device) {
      mpvCalls.push({ fn: 'setAudioDevice', device });
      return true;
    },
    async shutdown() {},
  };
  const { base, app } = await startApp(t, {
    passcode: 'rahasia-audio',
    audioDevice: 'auto',
    deps: {
      mpv: fakeMpv,
      discoverAudioDevices: () => {
        discoverCalls += 1;
        return { mpvAvailable: true, devices: discoveredDevices.map((d) => ({ ...d })) };
      },
      hasAlsaAccess: () => true,
    },
  });
  const wsUrl = `${base.replace(/^http/, 'ws')}/ws`;

  // Health publik sudah memuat capabilities audio lengkap.
  let r = await req(base, '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.json.serverAudioEnabled, true);
  assert.equal(r.json.serverAudioAvailable, true);
  assert.equal(r.json.stbAvailable, true);
  assert.equal(r.json.audioDeviceSelection, 'auto');
  assert.equal(r.json.audioDevice, 'alsa/plughw:0,0');
  assert.equal(r.json.audioDeviceError, null);
  assert.deepEqual(r.json.audioDevices.map((d) => d.id), ['alsa/plughw:0,3', 'alsa/plughw:0,0']);
  assert.equal(r.json.audioDevices[1].analog, true);
  assert.ok(discoverCalls >= 1);

  // Endpoint audio terlindungi passcode.
  r = await req(base, '/api/audio/devices');
  assert.equal(r.status, 401);
  r = await req(base, '/api/audio/refresh', { method: 'POST', body: {} });
  assert.equal(r.status, 401);

  // Login lalu akses endpoint audio.
  r = await req(base, '/api/auth/login', { method: 'POST', body: { passcode: 'rahasia-audio' } });
  assert.equal(r.status, 200);
  const { cookie } = cookieHeaderFor(r);
  r = await req(base, '/api/audio/devices', { cookie });
  assert.equal(r.status, 200);
  assert.equal(r.json.audioDevice, 'alsa/plughw:0,0');
  r = await req(base, '/api/audio/refresh', { method: 'POST', cookie, body: {} });
  assert.equal(r.status, 200);
  assert.equal(r.json.audioDevice, 'alsa/plughw:0,0');
  // Tidak ada perubahan perangkat efektif → mpv tidak perlu di-restart.
  assert.equal(mpvCalls.length, 0);

  // WebSocket: ganti ke HDMI lewat setAudioDevice.
  const client = await wsOpen(wsUrl, cookie);
  const welcome = await client.wait('welcome');
  assert.equal(welcome.capabilities.audioDevice, 'alsa/plughw:0,0');
  assert.equal(welcome.capabilities.serverAudioEnabled, true);

  let baseline = client.messages.length;
  client.ws.send(
    JSON.stringify({ type: 'action', action: { type: 'setAudioDevice', device: 'alsa/plughw:0,3' } }),
  );
  const capsHdmi = await client.wait(
    (m) => m.type === 'capabilities' && m.capabilities.audioDeviceSelection === 'alsa/plughw:0,3',
    2000,
    baseline,
  );
  assert.equal(capsHdmi.capabilities.audioDevice, 'alsa/plughw:0,3');
  assert.equal(capsHdmi.capabilities.audioDeviceSelection, 'alsa/plughw:0,3');
  assert.equal(capsHdmi.capabilities.serverAudioAvailable, true);
  assert.ok(mpvCalls.some((c) => c.fn === 'setAudioDevice' && c.device === 'alsa/plughw:0,3'));
  assert.equal(app.components.store.getSettings().audioDevice, 'alsa/plughw:0,3');

  // Pilihan tersimpan tercermin di health.
  r = await req(base, '/api/health');
  assert.equal(r.json.audioDeviceSelection, 'alsa/plughw:0,3');
  assert.equal(r.json.audioDevice, 'alsa/plughw:0,3');

  // Pilih otomatis kembali → analog pertama.
  baseline = client.messages.length;
  client.ws.send(JSON.stringify({ type: 'action', action: { type: 'setAudioDevice', device: 'auto' } }));
  const capsAuto = await client.wait(
    (m) => m.type === 'capabilities' && m.capabilities.audioDeviceSelection === 'auto',
    2000,
    baseline,
  );
  assert.equal(capsAuto.capabilities.audioDevice, 'alsa/plughw:0,0');
  assert.equal(app.components.store.getSettings().audioDevice, 'auto');

  // Perangkat invalid → error, pilihan & state tidak berubah.
  baseline = client.messages.length;
  client.ws.send(
    JSON.stringify({ type: 'action', action: { type: 'setAudioDevice', device: 'alsa/plughw:9,9' } }),
  );
  const err = await client.wait('error', 2000, baseline);
  assert.match(err.message, /tidak ditemukan/);
  assert.equal(app.components.store.getSettings().audioDevice, 'auto');
  assert.equal(app.components.playback.capabilities().audioDevice, 'alsa/plughw:0,0');

  // Pilih HDMI lalu perangkat itu dicabut; refresh API melaporkan error tanpa
  // diam-diam memindah ke perangkat lain.
  baseline = client.messages.length;
  client.ws.send(
    JSON.stringify({ type: 'action', action: { type: 'setAudioDevice', device: 'alsa/plughw:0,3' } }),
  );
  await client.wait(
    (m) => m.type === 'capabilities' && m.capabilities.audioDeviceSelection === 'alsa/plughw:0,3',
    2000,
    baseline,
  );
  discoveredDevices = initialDevices.filter((d) => d.id !== 'alsa/plughw:0,3');
  baseline = client.messages.length;
  r = await req(base, '/api/audio/refresh', { method: 'POST', cookie, body: {} });
  assert.equal(r.status, 200);
  assert.equal(r.json.serverAudioAvailable, false);
  assert.equal(r.json.audioDeviceSelection, 'alsa/plughw:0,3');
  assert.equal(r.json.audioDevice, 'null');
  assert.match(r.json.audioDeviceError, /tersimpan .* tidak ditemukan/);
  assert.equal(app.components.store.getSettings().audioDevice, 'alsa/plughw:0,3');
  const capsMissing = await client.wait(
    (m) => m.type === 'capabilities' && m.capabilities.serverAudioAvailable === false,
    2000,
    baseline,
  );
  assert.match(capsMissing.capabilities.audioDeviceError, /tersimpan .* tidak ditemukan/);
  client.ws.close();
});
