import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createPlayback } from '../server/playback.js';
import { createAudioManager, parseMpvAudioDevices } from '../server/audio.js';

const CONFIG = { port: 8787, internalToken: 'token-internal', audioDevice: 'null' };
const flush = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

function makeStore(initial = {}) {
  let settings = { volume: 70, muted: false, ...initial };
  const updates = [];
  return {
    updates,
    getSettings: () => ({ ...settings }),
    updateSettings(patch) {
      updates.push({ ...patch });
      if (patch.volume !== undefined) {
        const v = Number(patch.volume);
        if (Number.isFinite(v)) settings.volume = Math.min(100, Math.max(0, Math.round(v)));
      }
      if (patch.muted !== undefined) settings.muted = Boolean(patch.muted);
      if (patch.audioDevice !== undefined) {
        const selected = String(patch.audioDevice ?? '').trim();
        if (selected && selected !== 'null') settings.audioDevice = selected;
        else delete settings.audioDevice;
      }
      return { ...settings };
    },
  };
}

function makeConn() {
  const sent = [];
  return {
    sent,
    send(obj) {
      sent.push(structuredClone(obj));
    },
    sendRaw(str) {
      sent.push(JSON.parse(str));
    },
    clear() {
      sent.length = 0;
    },
    last(type) {
      for (let i = sent.length - 1; i >= 0; i -= 1) {
        if (sent[i].type === type) return sent[i];
      }
      return null;
    },
  };
}

function T(i, extra = {}) {
  return {
    videoId: `vid000${i}`,
    title: `Lagu ${i}`,
    artist: `Artis ${i}`,
    durationSeconds: 100 + i,
    ...extra,
  };
}

function makeYtdlp(overrides = {}) {
  const calls = { resolve: [], prefetch: [] };
  return {
    calls,
    async resolveSpotifyTrack(arg) {
      calls.resolve.push(arg);
      return { videoId: 'resolved01', durationSeconds: 201 };
    },
    async prefetch(videoId) {
      calls.prefetch.push(videoId);
    },
    ...overrides,
  };
}

function setup(
  t,
  {
    config = CONFIG,
    stbAvailable = false,
    mpv = null,
    audio = null,
    loudness = null,
    ytdlp = makeYtdlp(),
    store = makeStore(),
    rng = () => 0.42,
  } = {},
) {
  const pb = createPlayback({
    config,
    store,
    ytdlp,
    mpv,
    audio,
    loudness,
    stbAvailable,
    logger: { warn() {}, error() {} },
    rng,
  });
  t.after(async () => {
    await pb.shutdown();
  });
  const c1 = makeConn();
  const e1 = pb.registerClient(c1);
  pb.sendWelcome(e1);
  return { pb, store, ytdlp, c1, e1 };
}

async function register(pb, conn, name = 'Perangkat') {
  const entry = pb.registerClient(conn);
  pb.sendWelcome(entry);
  await pb.handleMessage(entry, { type: 'hello', name });
  return entry;
}

async function startDevice(t, tracks, index = 0, opts = {}) {
  const env = setup(t, opts);
  const conn = makeConn();
  const entry = await register(env.pb, conn, 'HP Uji');
  await env.pb.handleMessage(entry, { type: 'action', action: { type: 'play', tracks, index } });
  return { ...env, conn, entry };
}

async function reportPlaying(pb, entry, state, position = 0, duration) {
  await pb.handleMessage(entry, {
    type: 'devicePlaying',
    uid: state.currentTrack.uid,
    position,
    ...(duration !== undefined ? { duration } : {}),
  });
}

test('welcome, hello, dan play membuat antrean unik di output device', async (t) => {
  const env = setup(t);
  const { pb, c1, e1 } = env;

  const welcome = c1.last('welcome');
  assert.equal(welcome.connectionId, e1.id);
  assert.deepEqual(welcome.capabilities, {
    serverAudioEnabled: false,
    serverAudioAvailable: false,
    stbAvailable: false,
    audioDevice: 'null',
    audioDeviceSelection: 'null',
    audioDevices: [],
    audioDeviceError: null,
  });

  await pb.handleMessage(e1, { type: 'hello', name: '  HP   Vazul  ' });
  let stateMsg = c1.last('state');
  assert.deepEqual(stateMsg.clients, [{ id: e1.id, name: 'HP Vazul', needsActivation: false }]);

  await pb.handleMessage(e1, {
    type: 'action',
    action: { type: 'play', tracks: [T(1), T(2), T(3)], index: 1 },
  });
  const s = pb.getState();
  assert.equal(s.queue.length, 3);
  assert.equal(new Set(s.queue.map((x) => x.uid)).size, 3);
  assert.ok(s.queue.every((x) => x.uid.startsWith('q_')));
  assert.equal(s.queueIndex, 1);
  assert.equal(s.orderPos, 1);
  assert.deepEqual(s.order, [0, 1, 2]);
  assert.equal(s.currentTrack.title, 'Lagu 2');
  assert.equal(s.isPlaying, true);
  assert.equal(s.isLoading, true);
  assert.equal(s.position, 0);
  assert.equal(s.duration, 102);
  assert.equal(s.streamNonce, 1);
  assert.equal(s.shuffle, false);
  assert.equal(s.repeatMode, 'off');
  assert.deepEqual(s.output, { type: 'device', clientId: e1.id, name: 'HP Vazul' });

  // Tanpa devicePlaying, posisi tidak dianggap maju.
  assert.equal(s.isLoading, true);
  assert.ok(c1.last('state').state.output.clientId === e1.id);

  // devicePlaying dari client/uid yang salah diabaikan.
  const otherConn = makeConn();
  const other = await register(pb, otherConn, 'Lain');
  await pb.handleMessage(other, { type: 'devicePlaying', uid: s.currentTrack.uid, position: 50 });
  assert.equal(pb.getState().position, 0);
  await pb.handleMessage(other, { type: 'devicePlaying', uid: 'q_salah', position: 50 });
  assert.equal(pb.getState().position, 0);

  await reportPlaying(pb, e1, pb.getState(), 12.5, 200.25);
  assert.equal(s.isLoading, false);
  assert.equal(s.position, 12.5);
  assert.equal(s.duration, 200.25);
  assert.equal(s.isPlaying, true);
  assert.equal(s.error, null);
});

test('play menyaring track tidak valid dan memilih track valid', async (t) => {
  const { pb, entry } = await startDevice(t, [{ title: 'rusak' }, { videoId: 'bad id', title: 'rusak 2' }, T(1)], 0);
  await pb.handleMessage(entry, { type: 'action', action: { type: 'seek', position: 0 } });
  const s = pb.getState();
  assert.equal(s.queue.length, 1);
  assert.equal(s.currentTrack.title, 'Lagu 1');
});

test('aksi play kosong dan aksi tidak dikenal mengirim error ke koneksi', async (t) => {
  const env = setup(t);
  const { pb, c1, e1 } = env;
  c1.clear();

  await pb.handleMessage(e1, { type: 'action', action: { type: 'play', tracks: [], index: 0 } });
  assert.match(c1.last('error').message, /Tidak ada lagu untuk diputar/);
  assert.equal(pb.getState().currentTrack, null);

  await pb.handleMessage(e1, { type: 'action', action: { type: 'ngawur' } });
  assert.match(c1.last('error').message, /Aksi tidak dikenal: ngawur/);

  await pb.handleMessage(e1, { type: 'action', action: null });
  assert.match(c1.last('error').message, /Aksi tidak valid/);

  // Pesan bukan JSON / tipe tak dikenal tidak melempar.
  await pb.handleMessage(e1, null);
  await pb.handleMessage(e1, { type: 'entah' });
  await pb.handleMessage(e1, { type: 'ping', t: 123 });
  assert.deepEqual(c1.last('pong'), { type: 'pong', t: 123 });
});

test('play dengan shuffle mempertahankan lagu terpilih di depan; toggle shuffle & repeat', async (t) => {
  const { pb, entry } = await startDevice(t, [T(1), T(2), T(3), T(4)], 2);
  const queue = pb.getState().queue;
  const currentUid = pb.getState().currentTrack.uid;

  await pb.handleMessage(entry, { type: 'action', action: { type: 'toggleShuffle' } });
  let s = pb.getState();
  assert.equal(s.shuffle, true);
  assert.equal(s.order[0], 2);
  assert.equal(s.orderPos, 0);
  assert.equal(s.queueIndex, 2);
  assert.equal(s.currentTrack.uid, currentUid);
  assert.deepEqual(s.order.slice().sort((a, b) => a - b), [0, 1, 2, 3]);
  assert.equal(new Set(s.order).size, 4);

  await pb.handleMessage(entry, { type: 'action', action: { type: 'toggleShuffle' } });
  s = pb.getState();
  assert.equal(s.shuffle, false);
  assert.deepEqual(s.order, [0, 1, 2, 3]);
  assert.equal(s.orderPos, 2);
  assert.equal(s.queueIndex, 2);
  assert.equal(s.currentTrack.uid, currentUid);
  assert.deepEqual(
    s.queue.map((x) => x.uid),
    queue.map((x) => x.uid),
  );

  await pb.handleMessage(entry, { type: 'action', action: { type: 'cycleRepeat' } });
  assert.equal(pb.getState().repeatMode, 'all');
  await pb.handleMessage(entry, { type: 'action', action: { type: 'cycleRepeat' } });
  assert.equal(pb.getState().repeatMode, 'one');
  await pb.handleMessage(entry, { type: 'action', action: { type: 'cycleRepeat' } });
  assert.equal(pb.getState().repeatMode, 'off');
});

function ready() {
  return createPlayback({
    config: CONFIG,
    store: makeStore(),
    ytdlp: makeYtdlp(),
    mpv: null,
    stbAvailable: false,
    logger: { warn() {}, error() {} },
    rng: () => 0.3,
  });
}

test('play saat shuffle sudah aktif: track terpilih tetap pertama di order', async (t) => {
  const pb = ready();
  t.after(() => pb.shutdown());
  const conn = makeConn();
  const entry = await register(pb, conn, 'HP');
  await pb.handleMessage(entry, { type: 'action', action: { type: 'toggleShuffle' } });
  assert.equal(pb.getState().shuffle, true);

  await pb.handleMessage(entry, {
    type: 'action',
    action: { type: 'play', tracks: [T(1), T(2), T(3), T(4), T(5)], index: 3 },
  });
  const s = pb.getState();
  assert.equal(s.shuffle, true);
  assert.equal(s.order[0], 3);
  assert.equal(s.orderPos, 0);
  assert.equal(s.queueIndex, 3);
  assert.equal(s.currentTrack.title, 'Lagu 4');
  assert.equal(new Set(s.order).size, 5);
});

test('next manual memindahkan lagu & prev >3 detik mengulang lagu; <=3 detik mundur', async (t) => {
  const { pb, entry } = await startDevice(t, [T(1), T(2), T(3)], 0);
  let s = pb.getState();
  const uid0 = s.currentTrack.uid;
  let nonce = s.streamNonce;
  await reportPlaying(pb, entry, s, 5, 101);

  await pb.handleMessage(entry, { type: 'action', action: { type: 'next' } });
  s = pb.getState();
  const uid1 = s.currentTrack.uid;
  assert.equal(s.queueIndex, 1);
  assert.equal(s.orderPos, 1);
  assert.equal(s.currentTrack.title, 'Lagu 2');
  assert.equal(s.position, 0);
  assert.equal(s.duration, 102);
  assert.equal(s.isPlaying, true);
  assert.equal(s.isLoading, true);
  assert.equal(s.streamNonce, nonce + 1);
  assert.notEqual(uid1, uid0);
  nonce = s.streamNonce;

  await reportPlaying(pb, entry, s, 10, 102);
  // seek valid, clamp, negatif, dan NaN
  await pb.handleMessage(entry, { type: 'action', action: { type: 'seek', position: 50 } });
  s = pb.getState();
  assert.equal(s.position, 50);
  const seekNonceAfter = s.seekNonce;
  assert.equal(s.isLoading, false);

  await pb.handleMessage(entry, { type: 'action', action: { type: 'seek', position: 99999 } });
  assert.equal(pb.getState().position, 102);
  await pb.handleMessage(entry, { type: 'action', action: { type: 'seek', position: -5 } });
  assert.equal(pb.getState().position, 0);
  const beforeInvalid = pb.getState().seekNonce;
  await pb.handleMessage(entry, { type: 'action', action: { type: 'seek', position: 'abc' } });
  assert.equal(pb.getState().seekNonce, beforeInvalid);

  // Posisi > 3 detik: prev mengulang lagu ini dari awal (uid & streamNonce tetap)
  await pb.handleMessage(entry, { type: 'action', action: { type: 'seek', position: 20 } });
  assert.ok(pb.getState().seekNonce > seekNonceAfter);
  await pb.handleMessage(entry, { type: 'action', action: { type: 'prev' } });
  s = pb.getState();
  assert.equal(s.currentTrack.uid, uid1);
  assert.equal(s.position, 0);
  assert.equal(s.streamNonce, nonce);

  // Posisi <= 3 detik: prev mundur ke lagu sebelumnya
  await reportPlaying(pb, entry, s, 2.5, 102);
  await pb.handleMessage(entry, { type: 'action', action: { type: 'prev' } });
  s = pb.getState();
  assert.equal(s.currentTrack.uid, uid0);
  assert.equal(s.queueIndex, 0);
  assert.equal(s.isPlaying, true);
  assert.equal(s.isLoading, true);
  assert.equal(s.streamNonce, nonce + 1);
});

test('repeat one: akhir alami mengulang; manual next tetap maju; repeat off berhenti di akhir', async (t) => {
  const { pb, entry } = await startDevice(t, [T(1), T(2), T(3)], 0);
  let s = pb.getState();
  const uid0 = s.currentTrack.uid;
  await reportPlaying(pb, entry, s, 10, 101);
  // repeat one
  await pb.handleMessage(entry, { type: 'action', action: { type: 'cycleRepeat' } });
  await pb.handleMessage(entry, { type: 'action', action: { type: 'cycleRepeat' } });
  assert.equal(pb.getState().repeatMode, 'one');
  const nonceBeforeRepeat = pb.getState().streamNonce;

  await pb.handleMessage(entry, { type: 'deviceEnded', uid: uid0 });
  await flush();
  s = pb.getState();
  assert.equal(s.currentTrack.uid, uid0);
  assert.equal(s.isPlaying, true);
  assert.equal(s.isLoading, true);
  assert.equal(s.position, 0);
  assert.equal(s.streamNonce, nonceBeforeRepeat + 1);
  await reportPlaying(pb, entry, s, 5, 101);

  // manual next saat repeat one → pindah ke lagu berikutnya (bukan replay)
  await pb.handleMessage(entry, { type: 'action', action: { type: 'next' } });
  s = pb.getState();
  assert.equal(s.queueIndex, 1);
  assert.equal(s.currentTrack.title, 'Lagu 2');
  await reportPlaying(pb, entry, s, 5, 102);

  // Matikan repeat (one → off) lalu lompat ke lagu terakhir
  await pb.handleMessage(entry, { type: 'action', action: { type: 'cycleRepeat' } });
  assert.equal(pb.getState().repeatMode, 'off');
  await pb.handleMessage(entry, { type: 'action', action: { type: 'jump', orderPos: 2 } });
  s = pb.getState();
  assert.equal(s.currentTrack.title, 'Lagu 3');
  assert.equal(s.isPlaying, true);
  await reportPlaying(pb, entry, s, 5, 103);
  const lastUid = s.currentTrack.uid;

  // deviceEnded dengan uid salah diabaikan
  await pb.handleMessage(entry, { type: 'deviceEnded', uid: 'q_salah' });
  await flush();
  assert.equal(pb.getState().isPlaying, true);

  // akhir alami di lagu terakhir repeat off → berhenti di ujung
  await pb.handleMessage(entry, { type: 'deviceEnded', uid: lastUid });
  await flush();
  s = pb.getState();
  assert.equal(s.isPlaying, false);
  assert.equal(s.isLoading, false);
  assert.equal(s.position, s.duration);
  assert.equal(s.duration, 103);
  assert.equal(s.currentTrack.uid, lastUid);

  // manual next di lagu terakhir repeat off tidak melakukan apa-apa
  await pb.handleMessage(entry, { type: 'action', action: { type: 'next' } });
  s = pb.getState();
  assert.equal(s.currentTrack.uid, lastUid);
  assert.equal(s.isPlaying, false);
  assert.equal(s.queueIndex, 2);

  // repeat all → akhir alami membungkus ke lagu pertama
  await pb.handleMessage(entry, { type: 'action', action: { type: 'cycleRepeat' } });
  assert.equal(pb.getState().repeatMode, 'all');
  // toggle saat berhenti di ujung akan mengulang dari awal
  await pb.handleMessage(entry, { type: 'action', action: { type: 'toggle' } });
  s = pb.getState();
  assert.equal(s.isPlaying, true);
  assert.equal(s.position, 0);
  assert.equal(s.isLoading, true);
  await reportPlaying(pb, entry, s, 5, 103);
  await pb.handleMessage(entry, { type: 'deviceEnded', uid: s.currentTrack.uid });
  await flush();
  s = pb.getState();
  assert.equal(s.queueIndex, 0);
  assert.equal(s.currentTrack.uid, uid0);
  assert.equal(s.isPlaying, true);
  assert.equal(s.orderPos, 0);
});

test('prev di awal antrean: restart biasa, atau membungkus ke akhir saat repeat all', async (t) => {
  const { pb, entry } = await startDevice(t, [T(1), T(2)], 0);
  let s = pb.getState();
  await reportPlaying(pb, entry, s, 1, 101);
  await pb.handleMessage(entry, { type: 'action', action: { type: 'prev' } });
  s = pb.getState();
  assert.equal(s.currentTrack.title, 'Lagu 1');
  assert.equal(s.position, 0);
  assert.equal(s.queueIndex, 0);

  await pb.handleMessage(entry, { type: 'action', action: { type: 'cycleRepeat' } });
  await reportPlaying(pb, entry, s, 1, 101);
  await pb.handleMessage(entry, { type: 'action', action: { type: 'prev' } });
  s = pb.getState();
  assert.equal(s.currentTrack.title, 'Lagu 2');
  assert.equal(s.queueIndex, 1);
  assert.equal(s.isPlaying, true);
});

test('jump ke posisi order, validasi input, dan putar dari posisi berhenti', async (t) => {
  const { pb, entry } = await startDevice(t, [T(1), T(2), T(3)], 0);
  await reportPlaying(pb, entry, pb.getState(), 8, 101);

  await pb.handleMessage(entry, { type: 'action', action: { type: 'jump', orderPos: 2 } });
  let s = pb.getState();
  assert.equal(s.currentTrack.title, 'Lagu 3');
  assert.equal(s.queueIndex, 2);
  assert.equal(s.orderPos, 2);
  assert.equal(s.isPlaying, true);
  assert.equal(s.isLoading, true);
  assert.equal(s.position, 0);

  await reportPlaying(pb, entry, s, 4, 103);
  const uid = s.currentTrack.uid;
  const nonce = s.streamNonce;
  for (const bad of [-1, 3, 99, 'abc', null]) {
    await pb.handleMessage(entry, { type: 'action', action: { type: 'jump', orderPos: bad } });
    const cur = pb.getState();
    assert.equal(cur.currentTrack.uid, uid, `orderPos=${bad}`);
    assert.equal(cur.streamNonce, nonce, `orderPos=${bad}`);
  }
});

test('toggle pause & resume pada device: jeda menyimpan posisi, lanjut memuat ulang status', async (t) => {
  const { pb, entry } = await startDevice(t, [T(1), T(2)], 0);
  let s = pb.getState();
  await reportPlaying(pb, entry, s, 42.5, 101);
  const seekNonceBefore = pb.getState().seekNonce;

  await pb.handleMessage(entry, { type: 'action', action: { type: 'toggle' } });
  s = pb.getState();
  assert.equal(s.isPlaying, false);
  assert.equal(s.isLoading, false);
  assert.ok(Math.abs(s.position - 42.5) < 0.2);
  assert.equal(s.streamNonce, 1);
  assert.equal(s.seekNonce, seekNonceBefore);
  const pausedAt = s.position;

  await pb.handleMessage(entry, { type: 'action', action: { type: 'toggle' } });
  s = pb.getState();
  assert.equal(s.isPlaying, true);
  assert.equal(s.isLoading, true);
  assert.equal(s.position, pausedAt);
  assert.equal(s.streamNonce, 1);
  assert.equal(s.seekNonce, seekNonceBefore);
  await reportPlaying(pb, entry, s, pausedAt + 0.5, 101);
  assert.equal(pb.getState().isLoading, false);
  assert.equal(pb.getState().position, pausedAt + 0.5);
});

test('deviceError menghentikan pemutaran dengan pesan; retry memuat ulang fresh', async (t) => {
  const env = setup(t);
  const { pb, c1 } = env;
  const conn = makeConn();
  const entry = await register(pb, conn, 'HP');
  await pb.handleMessage(entry, { type: 'action', action: { type: 'play', tracks: [T(1)], index: 0 } });
  let s = pb.getState();
  const uid = s.currentTrack.uid;
  await reportPlaying(pb, entry, s, 10, 101);

  // deviceError dari client lain atau uid lain diabaikan
  await pb.handleMessage(entry, { type: 'deviceError', uid: 'q_lain', message: 'x' });
  assert.equal(pb.getState().error, null);
  const otherConn = makeConn();
  const other = await register(pb, otherConn, 'Lain');
  await pb.handleMessage(other, { type: 'deviceError', uid, message: 'x' });
  assert.equal(pb.getState().error, null);

  await pb.handleMessage(entry, { type: 'deviceError', uid, message: 'Audio rusak' });
  s = pb.getState();
  assert.equal(s.isPlaying, false);
  assert.equal(s.isLoading, false);
  assert.match(s.error, /Gagal memutar audio di perangkat ini: Audio rusak/);
  assert.match(conn.last('state').state.error, /Audio rusak/);

  const nonce = s.streamNonce;
  await pb.handleMessage(entry, { type: 'action', action: { type: 'retry' } });
  s = pb.getState();
  assert.equal(s.isPlaying, true);
  assert.equal(s.error, null);
  assert.equal(s.streamFresh, true);
  assert.equal(s.isLoading, true);
  assert.equal(s.streamNonce, nonce + 1);
  assert.ok(s.position >= 10);
  // broadcast welcome/state tetap berjalan ke c1
  assert.ok(c1.sent.length >= 1);
});

test('koneksi output device terputus: output null, jeda, posisi & antrean dipertahankan', async (t) => {
  const env = setup(t);
  const { pb } = env;
  const connA = makeConn();
  const entryA = await register(pb, connA, 'HP A');
  const connB = makeConn();
  const entryB = await register(pb, connB, 'Laptop B');

  await pb.handleMessage(entryA, { type: 'action', action: { type: 'play', tracks: [T(1), T(2)], index: 0 } });
  let s = pb.getState();
  const currentUid = s.currentTrack.uid;
  await reportPlaying(pb, entryA, s, 25, 101);
  const nonce = s.streamNonce;

  // Memutus client non-aktif tidak mengubah output.
  pb.unregisterClient(entryB);
  assert.equal(pb.getState().output.clientId, entryA.id);
  assert.equal(pb.getState().isPlaying, true);

  connB.clear();
  pb.unregisterClient(entryA);
  s = pb.getState();
  assert.equal(s.output, null);
  assert.equal(s.isPlaying, false);
  assert.equal(s.isLoading, false);
  assert.equal(s.currentTrack.uid, currentUid);
  assert.equal(s.queue.length, 2);
  assert.equal(s.streamNonce, nonce);
  assert.ok(s.position >= 25);
  assert.equal(pb.getState().output, null);

  // unregister kedua kali aman.
  pb.unregisterClient(entryA);
  assert.equal(pb.getState().currentTrack.uid, currentUid);

  // Client lain play → output default jadi device miliknya, queue baru.
  const connC = makeConn();
  const entryC = await register(pb, connC, 'Tablet C');
  await pb.handleMessage(entryC, { type: 'action', action: { type: 'play', tracks: [T(5)], index: 0 } });
  s = pb.getState();
  assert.equal(s.output.type, 'device');
  assert.equal(s.output.clientId, entryC.id);
  assert.equal(s.currentTrack.title, 'Lagu 5');
  assert.equal(s.isPlaying, true);
});

test('volume & mute menyimpan ke store dan menyiarkan state', async (t) => {
  const store = makeStore();
  const env = setup(t, { store });
  const { pb, entry } = env;
  await pb.handleMessage(entry, { type: 'action', action: { type: 'setVolume', volume: 150 } });
  assert.equal(pb.getState().volume, 100);
  await pb.handleMessage(entry, { type: 'action', action: { type: 'setVolume', volume: -5 } });
  assert.equal(pb.getState().volume, 0);
  await pb.handleMessage(entry, { type: 'action', action: { type: 'setVolume', volume: 33.6 } });
  assert.equal(pb.getState().volume, 34);
  await pb.handleMessage(entry, { type: 'action', action: { type: 'setVolume', volume: 'abc' } });
  assert.equal(pb.getState().volume, 34);

  assert.equal(pb.getState().muted, false);
  await pb.handleMessage(entry, { type: 'action', action: { type: 'toggleMute' } });
  assert.equal(pb.getState().muted, true);
  await pb.handleMessage(entry, { type: 'action', action: { type: 'toggleMute' } });
  assert.equal(pb.getState().muted, false);
  assert.deepEqual(store.updates, [{ volume: 100 }, { volume: 0 }, { volume: 34 }, { muted: true }, { muted: false }]);
});

test('track Spotify di-resolve ke YouTube saat dimuat; kegagalan resolve menjadi error yang jelas', async (t) => {
  const ytdlp = makeYtdlp();
  const env = setup(t, { ytdlp });
  const conn = makeConn();
  const entry = await register(env.pb, conn, 'HP');
  const spotifyTrack = {
    source: 'spotify',
    spotifyId: '4cOdK2wGLETKBW3PvgPWqT',
    title: 'Lagu Spotify',
    artist: 'Artis Spotify',
    durationSeconds: 0,
  };
  await env.pb.handleMessage(entry, { type: 'action', action: { type: 'play', tracks: [spotifyTrack], index: 0 } });
  let s = env.pb.getState();
  assert.equal(ytdlp.calls.resolve.length, 1);
  assert.equal(ytdlp.calls.resolve[0].spotifyId, '4cOdK2wGLETKBW3PvgPWqT');
  assert.equal(ytdlp.calls.resolve[0].title, 'Lagu Spotify');
  assert.equal(s.currentTrack.videoId, 'resolved01');
  assert.equal(s.duration, 201);
  assert.equal(s.isPlaying, true);
  assert.equal(s.isLoading, true);
  await reportPlaying(env.pb, entry, s, 3, 201);
  assert.equal(env.pb.getState().isLoading, false);

  // Resolve gagal
  const failing = makeYtdlp({
    async resolveSpotifyTrack() {
      throw new Error('tidak ketemu');
    },
  });
  const env2 = setup(t, { ytdlp: failing });
  const conn2 = makeConn();
  const entry2 = await register(env2.pb, conn2, 'HP 2');
  await env2.pb.handleMessage(entry2, { type: 'action', action: { type: 'play', tracks: [spotifyTrack], index: 0 } });
  s = env2.pb.getState();
  assert.equal(s.isPlaying, false);
  assert.equal(s.isLoading, false);
  assert.match(s.error, /Gagal menemukan audio lagu di YouTube: tidak ketemu/);
});

test('setOutput device memindahkan pemutaran ke browser yang meminta & menyiarkan nonce baru', async (t) => {
  const env = setup(t);
  const { pb } = env;
  const connA = makeConn();
  const entryA = await register(pb, connA, 'HP A');
  const connB = makeConn();
  const entryB = await register(pb, connB, 'Laptop B');

  await pb.handleMessage(entryA, { type: 'action', action: { type: 'play', tracks: [T(1)], index: 0 } });
  let s = pb.getState();
  await reportPlaying(pb, entryA, s, 10, 101);
  const nonce = s.streamNonce;

  await pb.handleMessage(entryB, { type: 'action', action: { type: 'setOutput', output: 'device' } });
  s = pb.getState();
  assert.equal(s.output.type, 'device');
  assert.equal(s.output.clientId, entryB.id);
  assert.equal(s.output.name, 'Laptop B');
  assert.equal(s.isPlaying, true);
  assert.equal(s.isLoading, true);
  assert.equal(s.streamNonce, nonce + 1);
  assert.ok(s.position >= 10);

  // devicePlaying dari HP A (bukan output) diabaikan
  await pb.handleMessage(entryA, { type: 'devicePlaying', uid: s.currentTrack.uid, position: 99 });
  assert.ok(pb.getState().position < 50);
  // dari Laptop B diterima
  await reportPlaying(pb, entryB, pb.getState(), 99, 101);
  assert.equal(pb.getState().position, 99);
  assert.equal(pb.getState().isLoading, false);

  // setOutput sama = no-op
  const nonceSebelum = pb.getState().streamNonce;
  await pb.handleMessage(entryB, { type: 'action', action: { type: 'setOutput', output: 'device' } });
  assert.equal(pb.getState().streamNonce, nonceSebelum);

  // Output tidak valid / stb tidak tersedia → error ke koneksi
  await pb.handleMessage(entryB, { type: 'action', action: { type: 'setOutput', output: 'lain' } });
  assert.match(connB.last('error').message, /Output tidak valid/);
  await pb.handleMessage(entryB, { type: 'action', action: { type: 'setOutput', output: 'stb' } });
  assert.match(connB.last('error').message, /Output Speaker Server tidak tersedia/);
  assert.equal(pb.getState().output.clientId, entryB.id);
});

test('setOutput targetClientId: remote memilih browser lain, posisi lanjut, target invalid ditolak tanpa mengubah output', async (t) => {
  const env = setup(t);
  const { pb, c1: connA, e1: entryA } = env;
  await pb.handleMessage(entryA, { type: 'hello', name: 'HP A' });
  const connB = makeConn();
  const entryB = await register(pb, connB, 'Laptop B');
  const connC = makeConn();
  const entryC = await register(pb, connC, 'Tablet C');

  await pb.handleMessage(entryA, { type: 'action', action: { type: 'play', tracks: [T(1), T(2)], index: 0 } });
  let s = pb.getState();
  await reportPlaying(pb, entryA, s, 12, 101);
  const nonce = s.streamNonce;

  // Remote C memilih B sebagai output; C sendiri tetap remote.
  await pb.handleMessage(entryC, {
    type: 'action',
    action: { type: 'setOutput', output: 'device', targetClientId: entryB.id },
  });
  s = pb.getState();
  assert.deepEqual(s.output, { type: 'device', clientId: entryB.id, name: 'Laptop B' });
  assert.equal(s.isPlaying, true);
  assert.equal(s.isLoading, true);
  assert.equal(s.streamNonce, nonce + 1);
  assert.ok(s.position >= 12 && s.position < 50);
  assert.equal(connC.last('state').state.output.clientId, entryB.id);
  assert.deepEqual(
    connC.last('state').clients.map((c) => c.id),
    [entryA.id, entryB.id, entryC.id],
  );

  // Event dari output lama A diabaikan; event dari target B diterima.
  await pb.handleMessage(entryA, { type: 'devicePlaying', uid: s.currentTrack.uid, position: 90 });
  assert.ok(pb.getState().position < 50);
  await reportPlaying(pb, entryB, pb.getState(), 13.5, 101);
  assert.equal(pb.getState().position, 13.5);
  assert.equal(pb.getState().isLoading, false);

  // Target tidak dikenal: error ke pengirim, output & nonce tidak berubah.
  const before = pb.getState();
  await pb.handleMessage(entryC, {
    type: 'action',
    action: { type: 'setOutput', output: 'device', targetClientId: 'c_tidak_ada' },
  });
  assert.match(connC.last('error').message, /tidak ditemukan atau sudah terputus/);
  assert.deepEqual(pb.getState().output, before.output);
  assert.equal(pb.getState().streamNonce, before.streamNonce);
  assert.equal(pb.getState().isPlaying, true);

  // targetClientId kosong tetap kompatibel: memakai browser pengirim.
  await pb.handleMessage(entryC, {
    type: 'action',
    action: { type: 'setOutput', output: 'device', targetClientId: '   ' },
  });
  s = pb.getState();
  assert.equal(s.output.clientId, entryC.id);
  assert.equal(s.output.name, 'Tablet C');

  // Koneksi target aktif terputus: output dikosongkan, pemutaran dijeda.
  await reportPlaying(pb, entryC, s, 20, 101);
  pb.unregisterClient(entryC);
  s = pb.getState();
  assert.equal(s.output, null);
  assert.equal(s.isPlaying, false);
  assert.equal(s.isLoading, false);
  assert.equal(s.currentTrack.title, 'Lagu 1');
  assert.equal(s.queue.length, 2);
  assert.ok(s.position >= 20);
});

test('status needsActivation: hanya target aktif yang bisa menandai, hilang saat berbunyi atau ganti output', async (t) => {
  const env = setup(t);
  const { pb, c1: connA, e1: entryA } = env;
  await pb.handleMessage(entryA, { type: 'hello', name: 'HP A' });
  const connB = makeConn();
  const entryB = await register(pb, connB, 'Laptop B');
  const connC = makeConn();
  const entryC = await register(pb, connC, 'Tablet C');

  await pb.handleMessage(entryA, { type: 'action', action: { type: 'play', tracks: [T(1)], index: 0 } });
  const uid = pb.getState().currentTrack.uid;
  await reportPlaying(pb, entryA, pb.getState(), 10, 101);

  await pb.handleMessage(entryC, {
    type: 'action',
    action: { type: 'setOutput', output: 'device', targetClientId: entryB.id },
  });
  assert.equal(pb.getState().isLoading, true);
  const clientsOf = (conn) =>
    conn.last('state').clients.find((c) => c.id === entryB.id)?.needsActivation;

  // Bukan target / uid salah → tidak mengubah status dan tidak menyiarkan state baru.
  connB.clear();
  await pb.handleMessage(entryA, { type: 'deviceAudioBlocked', uid });
  assert.equal(connB.last('state'), null);
  await pb.handleMessage(entryB, { type: 'deviceAudioBlocked', uid: 'q_salah' });
  assert.equal(connB.last('state'), null);

  // Target B melaporkan autoplay diblokir → semua koneksi melihat status menunggu.
  await pb.handleMessage(entryB, { type: 'deviceAudioBlocked', uid });
  assert.equal(clientsOf(connA), true);
  assert.equal(clientsOf(connB), true);
  assert.equal(clientsOf(connC), true);
  assert.equal(pb.getState().isPlaying, true);
  assert.equal(pb.getState().isLoading, true);
  assert.ok(pb.getState().position < 50);

  // Berhasil berbunyi → status menunggu hilang.
  await reportPlaying(pb, entryB, pb.getState(), 11, 101);
  assert.equal(clientsOf(connC), false);
  assert.equal(pb.getState().isLoading, false);

  // Tandai lagi lalu pindah output → status target lama dibersihkan.
  await pb.handleMessage(entryB, { type: 'deviceAudioBlocked', uid });
  assert.equal(clientsOf(connC), true);
  await pb.handleMessage(entryA, {
    type: 'action',
    action: { type: 'setOutput', output: 'device', targetClientId: entryB.id },
  });
  // Memilih ulang target yang sama adalah no-op, status tidak berubah.
  assert.equal(clientsOf(connC), true);
  await pb.handleMessage(entryA, { type: 'action', action: { type: 'setOutput', output: 'device' } });
  assert.equal(clientsOf(connC), false);
  assert.equal(pb.getState().output.clientId, entryA.id);
});

test('setOutput remote saat dijeda: target dipilih tanpa memuat ulang paksa dan bisa lanjut saat play', async (t) => {
  const env = setup(t);
  const { pb, c1: connA, e1: entryA } = env;
  await pb.handleMessage(entryA, { type: 'hello', name: 'HP A' });
  const connB = makeConn();
  const entryB = await register(pb, connB, 'Laptop B');

  await pb.handleMessage(entryA, { type: 'action', action: { type: 'play', tracks: [T(1)], index: 0 } });
  let s = pb.getState();
  await reportPlaying(pb, entryA, s, 40, 101);
  await pb.handleMessage(entryA, { type: 'action', action: { type: 'toggle' } });
  assert.equal(pb.getState().isPlaying, false);

  await pb.handleMessage(entryA, {
    type: 'action',
    action: { type: 'setOutput', output: 'device', targetClientId: entryB.id },
  });
  s = pb.getState();
  assert.equal(s.output.clientId, entryB.id);
  assert.equal(s.isPlaying, false);
  assert.equal(s.isLoading, false);
  assert.equal(s.position, 40);

  // Play dari remote diteruskan ke target B.
  await pb.handleMessage(entryA, { type: 'action', action: { type: 'toggle' } });
  s = pb.getState();
  assert.equal(s.isPlaying, true);
  assert.equal(s.isLoading, true);
  await pb.handleMessage(entryB, { type: 'deviceAudioBlocked', uid: s.currentTrack.uid });
  assert.equal(
    connA.last('state').clients.find((c) => c.id === entryB.id).needsActivation,
    true,
  );
  await reportPlaying(pb, entryB, s, 40.5, 101);
  assert.equal(pb.getState().isLoading, false);
});

function makeFakeMpv() {
  const mpv = new EventEmitter();
  mpv.calls = [];
  mpv.idle = false;
  mpv.position = 0;
  mpv.duration = 180;
  mpv.device = null;
  mpv.load = async (url, opts) => {
    mpv.calls.push({ fn: 'load', url, ...opts });
    mpv.idle = false;
  };
  mpv.setAudioDevice = async (device) => {
    if (device === mpv.device) return false;
    mpv.calls.push({ fn: 'setAudioDevice', device });
    mpv.device = device;
    mpv.idle = true;
    mpv.position = 0;
    return true;
  };
  mpv.stop = () => {
    mpv.calls.push({ fn: 'stop' });
    mpv.idle = true;
  };
  mpv.setPaused = (paused) => {
    mpv.calls.push({ fn: 'setPaused', paused });
  };
  mpv.seek = (pos) => {
    mpv.calls.push({ fn: 'seek', pos });
    mpv.position = pos;
  };
  mpv.setVolume = (volume) => {
    mpv.calls.push({ fn: 'setVolume', volume });
  };
  mpv.setAudioGain = (gainDb) => {
    mpv.calls.push({ fn: 'setAudioGain', gainDb });
  };
  mpv.getPosition = () => mpv.position;
  mpv.getDuration = () => mpv.duration;
  mpv.isIdle = () => mpv.idle;
  mpv.shutdown = async () => {
    mpv.calls.push({ fn: 'shutdown' });
  };
  return mpv;
}

test('output STB: mpv.load dengan URL stream internal, fileLoaded, volume, pause, file ended', async (t) => {
  const mpv = makeFakeMpv();
  const { pb, entry } = await startDevice(t, [T(1), T(2)], 0, { stbAvailable: true, mpv });

  let s = pb.getState();
  assert.deepEqual(s.output, { type: 'stb' });
  assert.equal(s.isPlaying, true);
  assert.equal(s.isLoading, true);
  assert.equal(mpv.calls.length, 1);
  assert.equal(mpv.calls[0].fn, 'load');
  assert.equal(
    mpv.calls[0].url,
    'http://127.0.0.1:8787/api/stream/vid0001?key=token-internal',
  );
  assert.equal(mpv.calls[0].paused, false);
  assert.equal(mpv.calls[0].startPosition, 0);
  assert.equal(mpv.calls[0].volume, 70);

  // mpv selesai memuat file → loading false; durasi diambil dari mpv
  mpv.duration = 120;
  mpv.emit('fileLoaded');
  s = pb.getState();
  assert.equal(s.isLoading, false);
  assert.equal(s.isPlaying, true);
  assert.equal(s.duration, 120);
  assert.equal(s.position, 0);

  // Volume & mute diteruskan ke mpv dengan nilai efektif
  await pb.handleMessage(entry, { type: 'action', action: { type: 'setVolume', volume: 40 } });
  await pb.handleMessage(entry, { type: 'action', action: { type: 'toggleMute' } });
  assert.deepEqual(mpv.calls.at(-1), { fn: 'setVolume', volume: 0 });
  await pb.handleMessage(entry, { type: 'action', action: { type: 'toggleMute' } });
  assert.deepEqual(mpv.calls.at(-1), { fn: 'setVolume', volume: 40 });

  // Pause mengambil posisi dari mpv lalu menjeda
  mpv.position = 37;
  await pb.handleMessage(entry, { type: 'action', action: { type: 'toggle' } });
  s = pb.getState();
  assert.equal(s.isPlaying, false);
  assert.equal(s.position, 37);
  assert.ok(mpv.calls.some((c) => c.fn === 'setPaused' && c.paused === true));

  // Resume tanpa memuat ulang (mpv tidak idle) → setPaused(false)
  const loadsBefore = mpv.calls.filter((c) => c.fn === 'load').length;
  await pb.handleMessage(entry, { type: 'action', action: { type: 'toggle' } });
  s = pb.getState();
  assert.equal(s.isPlaying, true);
  assert.equal(s.isLoading, false);
  assert.equal(mpv.calls.filter((c) => c.fn === 'load').length, loadsBefore);
  assert.equal(mpv.calls.at(-1).fn, 'setPaused');
  assert.equal(mpv.calls.at(-1).paused, false);

  // Seek diteruskan ke mpv dan dibatasi durasi
  await pb.handleMessage(entry, { type: 'action', action: { type: 'seek', position: 500 } });
  assert.equal(pb.getState().position, 120);
  assert.deepEqual(mpv.calls.at(-1), { fn: 'seek', pos: 120 });

  // Akhir file dari mpv → lagu berikutnya dimuat
  mpv.position = 120;
  mpv.emit('ended');
  await flush();
  s = pb.getState();
  assert.equal(s.currentTrack.title, 'Lagu 2');
  assert.equal(s.queueIndex, 1);
  assert.equal(s.isPlaying, true);
  assert.equal(s.isLoading, true);
  assert.equal(mpv.calls.filter((c) => c.fn === 'load').length, loadsBefore + 1);

  // mpvError saat output server aktif → fail dengan pesan Speaker Server
  mpv.emit('mpvError', 'ALSA error');
  s = pb.getState();
  assert.equal(s.isPlaying, false);
  assert.equal(s.isLoading, false);
  assert.match(s.error, /Speaker Server: ALSA error/);

  // Pindah ke device → mpv.stop dipanggil, output menjadi device milik entry
  const connD = makeConn();
  const entryD = await register(pb, connD, 'Browser D');
  await pb.handleMessage(entryD, { type: 'action', action: { type: 'setOutput', output: 'device' } });
  s = pb.getState();
  assert.equal(s.output.type, 'device');
  assert.equal(s.output.clientId, entryD.id);
  assert.ok(mpv.calls.some((c) => c.fn === 'stop'));
  assert.ok(s.streamNonce >= 2);

  // Kembali ke stb → mpv.load dipanggil lagi dengan startPosition = posisi saat ini
  await pb.handleMessage(entryD, { type: 'action', action: { type: 'setOutput', output: 'stb' } });
  s = pb.getState();
  assert.deepEqual(s.output, { type: 'stb' });
  const lastLoad = mpv.calls.filter((c) => c.fn === 'load').at(-1);
  assert.ok(lastLoad.url.includes('/api/stream/vid0002?key=token-internal'));
  assert.ok(lastLoad.startPosition >= 0);
});

test('output STB: muat gagal menghasilkan pesan error yang jelas', async (t) => {
  const mpv = makeFakeMpv();
  mpv.load = async () => {
    throw new Error('Perangkat audio sibuk');
  };
  const { pb } = await startDevice(t, [T(1)], 0, { stbAvailable: true, mpv });
  const s = pb.getState();
  assert.equal(s.isPlaying, false);
  assert.equal(s.isLoading, false);
  assert.match(s.error, /Gagal memuat audio di Speaker Server: Perangkat audio sibuk/);
});

const AUDIO_MPV_HELP = `List of audio devices:
\talsa/plughw:0,3\tHDMI 0 (HDMI Audio Output)
\talsa/plughw:0,0\tBuilt-in Audio Analog Stereo
\tpulse/auto_null\tDummy Output
`;

function makeAudioEnv(store = makeStore(), devices = parseMpvAudioDevices(AUDIO_MPV_HELP)) {
  const config = { ...CONFIG, audioDevice: 'auto' };
  const logger = { log() {}, warn() {}, error() {} };
  const audio = createAudioManager({
    config,
    store,
    logger,
    discover: () => ({ mpvAvailable: true, devices }),
    hasAlsaAccess: () => true,
  });
  return { config, store, audio, devices, logger };
}

test('setAudioDevice: pilihan disimpan, mpv diarahkan ulang, capabilities disiarkan, lagu lanjut di posisi sama, dan perangkat invalid ditolak', async (t) => {
  const { config, store, audio } = makeAudioEnv();
  const mpv = makeFakeMpv();
  mpv.device = audio.getState().effectiveDevice;
  const { pb, conn, entry } = await startDevice(t, [T(1)], 0, { config, store, audio, mpv });

  let s = pb.getState();
  assert.deepEqual(s.output, { type: 'stb' });
  assert.equal(audio.getState().effectiveDevice, 'alsa/plughw:0,0');
  mpv.duration = 120;
  mpv.position = 42;
  mpv.emit('fileLoaded');
  // Setelah startPosition 0, fileLoaded tidak seek; atur posisi simulasi mpv.
  mpv.position = 42;
  assert.equal(pb.getState().isLoading, false);
  conn.clear();

  await pb.handleMessage(entry, {
    type: 'action',
    action: { type: 'setAudioDevice', device: 'alsa/plughw:0,3' },
  });

  assert.equal(store.getSettings().audioDevice, 'alsa/plughw:0,3');
  assert.equal(mpv.device, 'alsa/plughw:0,3');
  assert.deepEqual(
    mpv.calls.filter((c) => c.fn === 'setAudioDevice').at(-1),
    { fn: 'setAudioDevice', device: 'alsa/plughw:0,3' },
  );
  const capsMsg = conn.last('capabilities');
  assert.ok(capsMsg, 'capabilities harus disiarkan setelah ganti perangkat');
  assert.equal(capsMsg.capabilities.audioDeviceSelection, 'alsa/plughw:0,3');
  assert.equal(capsMsg.capabilities.audioDevice, 'alsa/plughw:0,3');
  assert.equal(capsMsg.capabilities.serverAudioAvailable, true);

  const lastLoad = mpv.calls.filter((c) => c.fn === 'load').at(-1);
  assert.equal(lastLoad.startPosition, 42);
  s = pb.getState();
  assert.deepEqual(s.output, { type: 'stb' });
  assert.equal(s.error, null);
  assert.equal(s.isPlaying, true);
  assert.equal(s.isLoading, true);
  assert.equal(s.position, 42);

  // Perangkat tidak dikenal → error ke koneksi, tidak ada panggilan mpv baru.
  conn.clear();
  const callsBefore = mpv.calls.length;
  await pb.handleMessage(entry, {
    type: 'action',
    action: { type: 'setAudioDevice', device: 'alsa/plughw:9,9' },
  });
  assert.match(conn.last('error').message, /tidak ditemukan/);
  assert.ok(conn.last('capabilities'));
  assert.equal(mpv.calls.length, callsBefore);
  assert.equal(store.getSettings().audioDevice, 'alsa/plughw:0,3');
  assert.equal(audio.getState().effectiveDevice, 'alsa/plughw:0,3');
  assert.deepEqual(pb.getState().output, { type: 'stb' });
});

test('setAudioDevice saat output browser: mpv diarahkan ulang tanpa memuat ulang lagu', async (t) => {
  const { config, store, audio } = makeAudioEnv();
  const mpv = makeFakeMpv();
  mpv.device = audio.getState().effectiveDevice;
  const { pb, entry } = await startDevice(t, [T(1)], 0, { config, store, audio, mpv });
  await pb.handleMessage(entry, { type: 'action', action: { type: 'setOutput', output: 'device' } });
  const loadsBefore = mpv.calls.filter((c) => c.fn === 'load').length;

  await pb.handleMessage(entry, {
    type: 'action',
    action: { type: 'setAudioDevice', device: 'alsa/plughw:0,3' },
  });
  assert.equal(mpv.device, 'alsa/plughw:0,3');
  assert.equal(mpv.calls.filter((c) => c.fn === 'load').length, loadsBefore);
  assert.equal(pb.getState().output.type, 'device');
  assert.equal(audio.getState().effectiveDevice, 'alsa/plughw:0,3');
});

test('refreshAudioDevices: perangkat analog baru terdeteksi di mode auto dan mpv direstart di posisi sama', async (t) => {
  const hdmiOnly = parseMpvAudioDevices(AUDIO_MPV_HELP).filter((d) => d.id === 'alsa/plughw:0,3');
  const dynamicDevices = [...hdmiOnly];
  const store = makeStore();
  const config = { ...CONFIG, audioDevice: 'auto' };
  const logger = { log() {}, warn() {}, error() {} };
  const audio = createAudioManager({
    config,
    store,
    logger,
    discover: () => ({ mpvAvailable: true, devices: dynamicDevices }),
    hasAlsaAccess: () => true,
  });
  const mpv = makeFakeMpv();
  mpv.device = audio.getState().effectiveDevice;
  assert.equal(mpv.device, 'alsa/plughw:0,3');
  const { pb, conn, entry } = await startDevice(t, [T(1)], 0, { config, store, audio, mpv });
  mpv.duration = 120;
  mpv.emit('fileLoaded');
  mpv.position = 33;
  conn.clear();

  // Tanpa perubahan perangkat, refresh tidak me-restart mpv.
  let res = await pb.refreshAudioDevices();
  assert.equal(res.audioDevice, 'alsa/plughw:0,3');
  assert.equal(mpv.calls.filter((c) => c.fn === 'setAudioDevice').length, 0);
  conn.clear();

  // Hotplug: perangkat analog muncul; mode auto berpindah ke kandidat analog pertama.
  dynamicDevices.push(...parseMpvAudioDevices(AUDIO_MPV_HELP).filter((d) => d.id !== 'alsa/plughw:0,3'));
  res = await pb.refreshAudioDevices();
  assert.equal(res.audioDeviceSelection, 'auto');
  assert.equal(res.audioDevice, 'alsa/plughw:0,0');
  assert.equal(res.audioDevices.length, 3);
  assert.equal(mpv.device, 'alsa/plughw:0,0');
  const lastLoad = mpv.calls.filter((c) => c.fn === 'load').at(-1);
  assert.equal(lastLoad.startPosition, 33);
  const caps = conn.last('capabilities');
  assert.equal(caps.capabilities.audioDevice, 'alsa/plughw:0,0');
  assert.deepEqual(pb.getState().output, { type: 'stb' });
  assert.equal(pb.getState().error, null);
});

test('refreshAudioDevices: perangkat tersimpan hilang menghentikan Speaker Server dan menampilkan error, bukan pindah diam-diam', async (t) => {
  const store = makeStore();
  const dynamicDevices = parseMpvAudioDevices(AUDIO_MPV_HELP);
  const config = { ...CONFIG, audioDevice: 'auto' };
  const audio = createAudioManager({
    config,
    store,
    logger: { log() {}, warn() {}, error() {} },
    discover: () => ({ mpvAvailable: true, devices: dynamicDevices }),
    hasAlsaAccess: () => true,
  });
  audio.select('alsa/plughw:0,0');
  const mpv = makeFakeMpv();
  mpv.device = audio.getState().effectiveDevice;
  const { pb, conn, entry } = await startDevice(t, [T(1)], 0, { config, store, audio, mpv });
  await pb.handleMessage(entry, { type: 'action', action: { type: 'setOutput', output: 'stb' } });
  assert.equal(pb.getState().output.type, 'stb');
  conn.clear();

  // Perangkat analog (tersimpan) dicabut; masih ada HDMI.
  dynamicDevices.splice(0, dynamicDevices.length, ...dynamicDevices.filter((d) => d.id !== 'alsa/plughw:0,0'));
  const res = await pb.refreshAudioDevices();
  assert.equal(res.serverAudioAvailable, false);
  assert.equal(res.audioDeviceSelection, 'alsa/plughw:0,0');
  assert.equal(res.audioDevice, 'null');
  assert.match(res.audioDeviceError, /tersimpan .* tidak ditemukan/);
  assert.equal(pb.getState().output, null);
  assert.equal(pb.getState().isPlaying, false);
  assert.match(pb.getState().error, /tersimpan .* tidak ditemukan/);
  assert.equal(mpv.device, 'null');
  const caps = conn.last('capabilities');
  assert.equal(caps.capabilities.stbAvailable, false);
});

function makeFakeLoudness({ cached = {}, gains = {}, analyzeImpl = null } = {}) {
  const map = new Map();
  for (const [videoId, value] of Object.entries(cached)) {
    map.set(videoId, typeof value === 'number' ? { gainDb: value } : value);
  }
  const calls = { analyze: [], shutdown: 0 };
  return {
    calls,
    getEntry(videoId) {
      return map.has(videoId) ? { ...map.get(videoId) } : null;
    },
    async analyze(videoId, url) {
      calls.analyze.push({ videoId, url });
      if (analyzeImpl) {
        const result = await analyzeImpl(videoId, url, map);
        if (result) map.set(videoId, result);
        return result;
      }
      const entry = map.get(videoId) || {
        gainDb: Number.isFinite(gains[videoId]) ? gains[videoId] : 0,
      };
      map.set(videoId, entry);
      return { ...entry };
    },
    shutdown() {
      calls.shutdown += 1;
    },
  };
}

async function waitForCondition(predicate, timeoutMs = 1000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await flush(5);
  }
  return Boolean(predicate());
}

test('loudness: antrean dianalisis di latar belakang berurutan dan gain diterapkan ke mpv/state', async (t) => {
  const mpv = makeFakeMpv();
  const loudness = makeFakeLoudness({
    gains: { vid0001: -4.2, vid0002: 3.1, vid0003: -1.5 },
  });
  const config = { ...CONFIG, loudnessAnalysisDelayMs: 0 };
  const { pb, c1 } = await startDevice(t, [T(1), T(2), T(3)], 0, {
    config,
    stbAvailable: true,
    mpv,
    loudness,
  });

  const done = await waitForCondition(
    () =>
      loudness.calls.analyze.length === 3 &&
      pb.getState().queue.every((x) => Number.isFinite(x.gainDb) && x.gainDb !== 0),
  );
  assert.equal(done, true);
  assert.deepEqual(
    loudness.calls.analyze.map((x) => x.videoId),
    ['vid0001', 'vid0002', 'vid0003'],
  );
  assert.equal(
    loudness.calls.analyze[0].url,
    'http://127.0.0.1:8787/api/stream/vid0001?key=token-internal',
  );
  assert.deepEqual(
    pb.getState().queue.map((x) => x.gainDb),
    [-4.2, 3.1, -1.5],
  );
  assert.equal(pb.getState().currentTrack.gainDb, -4.2);

  // Lagu pertama dimuat sebelum analisis selesai (gain 0), lalu dikoreksi live.
  const firstLoad = mpv.calls.find((c) => c.fn === 'load');
  assert.equal(firstLoad.gainDb, 0);
  assert.ok(mpv.calls.some((c) => c.fn === 'setAudioGain' && c.gainDb === -4.2));
  const latestState = c1.last('state').state;
  assert.equal(latestState.currentTrack.gainDb, -4.2);

  // Lagu berikutnya dimuat dengan gain dari cache latar belakang.
  mpv.duration = 101;
  mpv.emit('fileLoaded');
  mpv.position = 101;
  mpv.emit('ended');
  const moved = await waitForCondition(
    () => mpv.calls.filter((c) => c.fn === 'load').length >= 2,
  );
  assert.equal(moved, true);
  const secondLoad = mpv.calls.filter((c) => c.fn === 'load').at(-1);
  assert.ok(secondLoad.url.includes('/api/stream/vid0002?key=token-internal'));
  assert.equal(secondLoad.gainDb, 3.1);
});

test('loudness: gain dari cache langsung dipakai dan lagu ter-cache tidak dianalisis ulang', async (t) => {
  const mpv = makeFakeMpv();
  const loudness = makeFakeLoudness({
    cached: { vid0002: -3 },
    gains: { vid0001: 1.5 },
  });
  const config = { ...CONFIG, loudnessAnalysisDelayMs: 0 };
  const { pb } = await startDevice(t, [T(1), T(2)], 0, {
    config,
    stbAvailable: true,
    mpv,
    loudness,
  });

  const done = await waitForCondition(
    () => loudness.calls.analyze.length === 1 && pb.getState().queue[0].gainDb === 1.5,
  );
  assert.equal(done, true);
  assert.deepEqual(
    loudness.calls.analyze.map((x) => x.videoId),
    ['vid0001'],
  );
  assert.deepEqual(
    pb.getState().queue.map((x) => x.gainDb),
    [1.5, -3],
  );

  mpv.duration = 101;
  mpv.emit('fileLoaded');
  mpv.position = 101;
  mpv.emit('ended');
  const moved = await waitForCondition(
    () => mpv.calls.filter((c) => c.fn === 'load').length >= 2,
  );
  assert.equal(moved, true);
  const secondLoad = mpv.calls.filter((c) => c.fn === 'load').at(-1);
  assert.equal(secondLoad.gainDb, -3);
});

test('loudness: analisis gagal memakai gain netral dan tetap lanjut ke lagu berikutnya', async (t) => {
  const mpv = makeFakeMpv();
  const loudness = makeFakeLoudness({
    analyzeImpl: async (videoId) => {
      if (videoId === 'vid0001') throw new Error('FFmpeg gagal');
      return { gainDb: -2 };
    },
  });
  const config = { ...CONFIG, loudnessAnalysisDelayMs: 0 };
  const { pb } = await startDevice(t, [T(1), T(2)], 0, {
    config,
    stbAvailable: true,
    mpv,
    loudness,
  });

  const done = await waitForCondition(
    () => loudness.calls.analyze.length >= 2 && pb.getState().queue[1].gainDb === -2,
  );
  assert.equal(done, true);
  assert.deepEqual(
    loudness.calls.analyze.map((x) => x.videoId),
    ['vid0001', 'vid0002'],
  );
  assert.equal(pb.getState().queue[0].gainDb, 0);
  assert.equal(pb.getState().queue[1].gainDb, -2);
  assert.equal(pb.getState().error, null);
});
