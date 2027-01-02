import { sanitizeTrack, newQueueUid } from './tracks.js';
import { createStaticAudioAdapter } from './audio.js';
import {
  initialOrder,
  toggleShuffleOrder,
  nextTarget,
  prevTarget,
  cycleRepeatMode,
} from './player-logic.js';

const TICK_MS = 500;
const LOUDNESS_DELAY_MS = 200;
const LOUDNESS_MAX_ATTEMPTS = 4;
const LOUDNESS_RETRY_DELAYS_MS = [30000, 120000, 600000, 1800000];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function publicState(state) {
  return state;
}

/**
 * Satu sesi pemutaran global yang otoritatif untuk semua client.
 * Output aktif: 'stb' (Speaker Server / mpv, nama internal dipertahankan)
 * atau 'device' (satu koneksi browser).
 */
export function createPlayback({
  config,
  store,
  ytdlp,
  mpv = null,
  audio = null,
  loudness = null,
  stbAvailable,
  logger = console,
  rng = Math.random,
}) {
  const audioManager =
    audio ||
    createStaticAudioAdapter({
      config,
      available: stbAvailable !== undefined ? Boolean(stbAvailable) : Boolean(mpv),
    });
  const serverAudioAvailable = () => Boolean(audioManager.getState().available);
  const settings = store.getSettings();
  const clients = new Map(); // id -> { id, name, conn, needsActivation }
  let connSeq = 0;
  let loadSeq = 0;
  let lastTickAt = Date.now();
  let stbPending = null;
  let prefetchTimer = null;
  let loudnessRunning = false;
  let loudnessRetryTimer = null;
  const loudnessFailures = new Map();
  const loudnessDelayMs = Number.isFinite(Number(config?.loudnessAnalysisDelayMs))
    ? Math.max(0, Number(config.loudnessAnalysisDelayMs))
    : LOUDNESS_DELAY_MS;
  let shuttingDown = false;

  const state = {
    currentTrack: null,
    queue: [],
    order: [],
    orderPos: -1,
    queueIndex: -1,
    shuffle: false,
    repeatMode: 'off',
    isPlaying: false,
    isLoading: false,
    error: null,
    position: 0,
    duration: 0,
    seekNonce: 0,
    streamNonce: 0,
    streamFresh: false,
    volume: settings.volume,
    muted: settings.muted,
    output: null,
    updatedAt: Date.now(),
  };

  function listClients() {
    return [...clients.values()].map((c) => ({
      id: c.id,
      name: c.name,
      needsActivation: Boolean(c.needsActivation),
    }));
  }

  function effectiveVolume() {
    return state.muted ? 0 : state.volume;
  }

  function streamUrl(videoId, fresh = false) {
    const base = `http://127.0.0.1:${config.port}/api/stream/${encodeURIComponent(videoId)}?key=${encodeURIComponent(
      config.internalToken,
    )}`;
    return fresh ? `${base}&fresh=1` : base;
  }

  function normalizeTrackGain(track) {
    if (!loudness || !track?.videoId) return 0;
    const entry = loudness.getEntry?.(track.videoId);
    const gain = Number(entry?.gainDb);
    if (!Number.isFinite(gain)) return 0;
    return Math.round(gain * 100) / 100;
  }

  function applyLoudnessGains({ broadcast = true } = {}) {
    let changed = false;
    let currentChanged = false;
    for (const track of state.queue) {
      const next = normalizeTrackGain(track);
      const prev = Number.isFinite(track.gainDb) ? track.gainDb : null;
      if (prev === null || Math.abs(prev - next) > 0.005) {
        track.gainDb = next;
        changed = true;
        if (track === state.currentTrack) currentChanged = true;
      }
    }
    if (currentChanged && state.output?.type === 'stb' && state.currentTrack) {
      try {
        mpv?.setAudioGain?.(state.currentTrack.gainDb || 0);
      } catch (err) {
        logger.warn?.(`[loudness] gagal menerapkan gain ke mpv: ${err.message}`);
      }
    }
    if (changed && broadcast) broadcastFull();
    return changed;
  }

  function loudnessKeyForTrack(track) {
    if (track?.videoId) return `video:${track.videoId}`;
    return `spotify:${track?.spotifyId || track?.uid || ''}`;
  }

  function loudnessFailureBlocked(key) {
    const failure = loudnessFailures.get(key);
    if (!failure) return false;
    if (failure.attempts >= LOUDNESS_MAX_ATTEMPTS) return true;
    return Date.now() < failure.until;
  }

  function scheduleLoudnessRetry() {
    if (!loudness || shuttingDown || loudnessRunning) return;
    if (loudnessRetryTimer) {
      clearTimeout(loudnessRetryTimer);
      loudnessRetryTimer = null;
    }
    let earliest = Infinity;
    for (const failure of loudnessFailures.values()) {
      if (failure.attempts >= LOUDNESS_MAX_ATTEMPTS) continue;
      if (failure.until < earliest) earliest = failure.until;
    }
    if (!Number.isFinite(earliest)) return;
    const delay = Math.max(1000, earliest - Date.now());
    loudnessRetryTimer = setTimeout(() => {
      loudnessRetryTimer = null;
      kickLoudness();
    }, delay);
    loudnessRetryTimer.unref?.();
  }

  function recordLoudnessFailure(key, err) {
    const previous = loudnessFailures.get(key);
    const attempts = Math.min(LOUDNESS_MAX_ATTEMPTS, (previous?.attempts || 0) + 1);
    const delay = LOUDNESS_RETRY_DELAYS_MS[Math.min(attempts - 1, LOUDNESS_RETRY_DELAYS_MS.length - 1)];
    loudnessFailures.set(key, {
      attempts,
      until: attempts >= LOUDNESS_MAX_ATTEMPTS ? Infinity : Date.now() + delay,
    });
    const label = key.replace(/^(video|spotify):/, '');
    logger.warn?.(
      `[loudness] Analisis ${label} gagal (percobaan ${attempts}/${LOUDNESS_MAX_ATTEMPTS}): ${
        err?.message || err
      }`,
    );
    scheduleLoudnessRetry();
  }

  function loudnessPriorityTracks() {
    const ordered = [];
    const seen = new Set();
    const total = state.order.length;
    for (let i = 0; i < total; i += 1) {
      const pos = state.orderPos >= 0 ? (state.orderPos + i) % total : i;
      const idx = state.order[pos];
      const track = state.queue[idx];
      if (track && !seen.has(track.uid)) {
        seen.add(track.uid);
        ordered.push(track);
      }
    }
    for (const track of state.queue) {
      if (!seen.has(track.uid)) ordered.push(track);
    }
    return ordered;
  }

  function pickLoudnessCandidate() {
    if (!loudness) return null;
    for (const track of loudnessPriorityTracks()) {
      if (!track.videoId && !track.spotifyId) continue;
      if (track.videoId && loudness.getEntry?.(track.videoId)) continue;
      if (loudnessFailureBlocked(loudnessKeyForTrack(track))) continue;
      return track;
    }
    return null;
  }

  async function processLoudnessQueue() {
    if (!loudness || shuttingDown || loudnessRunning) return;
    loudnessRunning = true;
    try {
      while (!shuttingDown && loudness) {
        const track = pickLoudnessCandidate();
        if (!track) break;

        if (!track.videoId) {
          try {
            const resolved = await ytdlp.resolveSpotifyTrack({
              spotifyId: track.spotifyId,
              title: track.title,
              artist: track.artist,
              durationSeconds: track.durationSeconds,
            });
            if (shuttingDown) return;
            if (!resolved?.videoId) throw new Error('videoId hasil pencocokan Spotify kosong');
            track.videoId = resolved.videoId;
            if (resolved.durationSeconds && !track.durationSeconds) {
              track.durationSeconds = resolved.durationSeconds;
              if (track === state.currentTrack && !state.duration) {
                state.duration = resolved.durationSeconds;
              }
            }
            applyLoudnessGains();
          } catch (err) {
            if (shuttingDown) return;
            recordLoudnessFailure(`spotify:${track.spotifyId || track.uid}`, err);
            continue;
          }
        }

        const videoId = track.videoId;
        const failKey = `video:${videoId}`;
        if (loudnessFailureBlocked(failKey)) continue;
        if (loudness.getEntry?.(videoId)) {
          applyLoudnessGains();
          continue;
        }

        try {
          const entry = await loudness.analyze(videoId, streamUrl(videoId));
          if (shuttingDown) return;
          const gain = Number(entry?.gainDb);
          if (!entry || !Number.isFinite(gain)) {
            throw new Error('Gain loudness tidak valid');
          }
          loudnessFailures.delete(failKey);
          applyLoudnessGains();
        } catch (err) {
          if (shuttingDown) return;
          recordLoudnessFailure(failKey, err);
        }

        if (loudnessDelayMs > 0) await sleep(loudnessDelayMs);
      }
    } finally {
      loudnessRunning = false;
      scheduleLoudnessRetry();
    }
  }

  function kickLoudness() {
    if (!loudness || shuttingDown || loudnessRunning) return;
    processLoudnessQueue().catch((err) => {
      logger.warn?.(`[loudness] Worker berhenti: ${err?.message || err}`);
    });
  }

  function capabilities() {
    return audioManager.capabilities();
  }

  function broadcastRaw(payload) {
    for (const c of clients.values()) {
      try {
        c.conn.sendRaw(payload);
      } catch (err) {
        logger.warn?.(`[ws] gagal mengirim state ke ${c.id}: ${err.message}`);
      }
    }
  }

  function broadcastCapabilities() {
    if (shuttingDown) return;
    broadcastRaw(
      JSON.stringify({
        type: 'capabilities',
        capabilities: capabilities(),
      }),
    );
  }

  function broadcastFull() {
    if (shuttingDown) return;
    state.updatedAt = Date.now();
    broadcastRaw(
      JSON.stringify({
        type: 'state',
        state: publicState(state),
        clients: listClients(),
        capabilities: capabilities(),
      }),
    );
  }

  function broadcastTick() {
    if (shuttingDown || !state.currentTrack || !state.isPlaying || state.isLoading) return;
    syncPosition();
    const payload = JSON.stringify({
      type: 'tick',
      position: state.position,
      duration: state.duration,
      isPlaying: state.isPlaying,
      isLoading: state.isLoading,
    });
    for (const c of clients.values()) {
      try {
        c.conn.sendRaw(payload);
      } catch {
        // broadcast berikutnya akan membereskan
      }
    }
  }

  function sendError(conn, message) {
    try {
      conn.send({ type: 'error', message: String(message || 'Terjadi kesalahan') });
    } catch {
      // abaikan
    }
  }

  function syncPosition() {
    const now = Date.now();
    if (!state.currentTrack) {
      state.position = 0;
      lastTickAt = now;
      return;
    }
    if (state.output?.type === 'stb' && mpv) {
      if (state.isPlaying && !state.isLoading) {
        const p = mpv.getPosition();
        if (Number.isFinite(p)) state.position = Math.max(0, p);
        const d = mpv.getDuration();
        if (Number.isFinite(d) && d > 0) state.duration = d;
      }
    } else if (state.output?.type === 'device') {
      if (state.isPlaying && !state.isLoading) {
        const delta = Math.max(0, (now - lastTickAt) / 1000);
        state.position += Math.min(delta, 5);
        if (state.duration > 0) state.position = Math.min(state.position, state.duration);
        state.position = Math.max(0, state.position);
      }
    }
    lastTickAt = now;
  }

  function currentPosition() {
    syncPosition();
    return state.position;
  }

  function isAtEnd() {
    if (!state.currentTrack) return false;
    if (state.output?.type === 'stb' && mpv?.isIdle() && !state.isLoading) return true;
    if (state.duration > 0 && state.position >= state.duration - 0.35) return true;
    return false;
  }

  function fail(message) {
    loadSeq += 1;
    stbPending = null;
    state.isLoading = false;
    state.isPlaying = false;
    state.error = String(message || 'Gagal memutar audio');
    state.updatedAt = Date.now();
    broadcastFull();
  }

  function clearPrefetch() {
    if (prefetchTimer) {
      clearTimeout(prefetchTimer);
      prefetchTimer = null;
    }
  }

  function schedulePrefetch() {
    clearPrefetch();
    kickLoudness();
    if (!state.currentTrack || !state.isPlaying) return;
    prefetchTimer = setTimeout(async () => {
      prefetchTimer = null;
      try {
        if (!state.currentTrack || !state.isPlaying || state.repeatMode === 'one') return;
        const target = nextTarget({
          orderPos: state.orderPos,
          orderLength: state.order.length,
          repeatMode: state.repeatMode,
          natural: true,
        });
        if (target.kind !== 'move') return;
        const idx = state.order[target.orderPos];
        const nextTrack = state.queue[idx];
        if (!nextTrack || nextTrack.uid === state.currentTrack?.uid) return;
        if (!nextTrack.videoId) {
          const resolved = await ytdlp.resolveSpotifyTrack({
            spotifyId: nextTrack.spotifyId,
            title: nextTrack.title,
            artist: nextTrack.artist,
            durationSeconds: nextTrack.durationSeconds,
          });
          if (state.queue[idx] === nextTrack) {
            nextTrack.videoId = resolved.videoId;
            if (resolved.durationSeconds && !nextTrack.durationSeconds) {
              nextTrack.durationSeconds = resolved.durationSeconds;
            }
          }
          return;
        }
        await ytdlp.prefetch(nextTrack.videoId);
      } catch (err) {
        logger.warn?.(`[prefetch] dilewati: ${err.message}`);
      }
    }, 700);
    prefetchTimer.unref?.();
  }

  function setCurrentByOrderPos(orderPos) {
    state.orderPos = orderPos;
    state.queueIndex = state.order[orderPos];
    state.currentTrack = state.queue[state.queueIndex] || null;
    state.position = 0;
    state.duration = state.currentTrack?.durationSeconds || 0;
    state.seekNonce += 1;
    state.error = null;
  }

  function defaultOutputFor(conn) {
    if (serverAudioAvailable()) return { type: 'stb' };
    if (conn) return { type: 'device', clientId: conn.id, name: conn.name || 'Perangkat' };
    return null;
  }

  function outputIsDeviceAlive() {
    const out = state.output;
    if (!out) return false;
    if (out.type === 'stb') return serverAudioAvailable();
    if (out.type === 'device') return clients.has(out.clientId);
    return false;
  }

  /**
   * Muat lagu saat ini ke output aktif.
   * @param {{startPositionFlag?:boolean, startPosition?:number, fresh?:boolean}} opts
   */
  async function loadCurrent({ startPosition = 0, fresh = false, waitForDevice = null } = {}) {
    loadSeq += 1;
    const seq = loadSeq;
    const track = state.currentTrack;
    stbPending = null;
    if (!track) {
      state.isLoading = false;
      state.isPlaying = false;
      broadcastFull();
      return;
    }
    const start = Math.max(0, Number(startPosition) || 0);
    state.position = start;
    state.duration = Number(track.durationSeconds) || 0;
    state.isLoading = true;
    state.streamNonce += 1;
    state.streamFresh = Boolean(fresh);
    state.error = null;
    state.seekNonce += 1;
    lastTickAt = Date.now();
    broadcastFull();

    // Track Spotify: cocokkan ke YouTube dulu (audio selalu dari YouTube).
    if (!track.videoId) {
      try {
        const resolved = await ytdlp.resolveSpotifyTrack({
          spotifyId: track.spotifyId,
          title: track.title,
          artist: track.artist,
          durationSeconds: track.durationSeconds,
        });
        if (seq !== loadSeq) return;
        track.videoId = resolved.videoId;
        if (!state.duration && resolved.durationSeconds) state.duration = resolved.durationSeconds;
        applyLoudnessGains({ broadcast: false });
      } catch (err) {
        if (seq !== loadSeq) return;
        fail(`Gagal menemukan audio lagu di YouTube: ${err.message}`);
        return;
      }
    }
    if (seq !== loadSeq) return;

    const out = state.output;
    if (!out) {
      fail('Pilih output audio terlebih dahulu.');
      return;
    }
    kickLoudness();

    if (out.type === 'stb') {
      if (!mpv || !serverAudioAvailable()) {
        fail('Output Speaker Server tidak tersedia.');
        return;
      }
      try {
        stbPending = {
          seq,
          uid: track.uid,
          startPosition: start,
          paused: !state.isPlaying,
        };
        const url = streamUrl(track.videoId, fresh);
        await mpv.load(url, {
          paused: !state.isPlaying,
          startPosition: start,
          volume: effectiveVolume(),
          gainDb: Number.isFinite(track.gainDb) ? track.gainDb : 0,
        });
        if (seq !== loadSeq) return;
        broadcastFull();
      } catch (err) {
        if (seq !== loadSeq) return;
        fail(`Gagal memuat audio di Speaker Server: ${err.message}`);
      }
      return;
    }

    if (out.type === 'device') {
      if (!clients.has(out.clientId)) {
        fail('Perangkat output terputus. Pilih output lagi.');
        return;
      }
      // Jika sedang play, tunggu browser target mengonfirmasi devicePlaying.
      state.isLoading = Boolean(state.isPlaying);
      lastTickAt = Date.now();
      broadcastFull();
      return;
    }
    fail('Output audio tidak dikenali.');
  }

  async function play(rawTracks, rawIndex, entry) {
    const list = Array.isArray(rawTracks) ? rawTracks : [];
    const tracks = list
      .map((t) => sanitizeTrack(t))
      .filter(Boolean)
      .map((t) => ({ ...t, uid: newQueueUid(), gainDb: normalizeTrackGain(t) }));
    if (!tracks.length) throw new Error('Tidak ada lagu untuk diputar.');
    const index = clamp(Number.parseInt(rawIndex, 10) || 0, 0, tracks.length - 1);

    // Pastikan output valid; jika belum ada pilih default.
    if (!outputIsDeviceAlive()) {
      if (state.output?.type === 'stb') {
        stbPending = null;
        mpv?.stop();
      }
      state.output = defaultOutputFor(entry);
    }
    if (!state.output) throw new Error('Tidak ada output audio yang tersedia.');

    clearPrefetch();
    const { order, orderPos } = initialOrder(tracks.length, index, state.shuffle, rng);
    state.queue = tracks;
    state.order = order;
    state.orderPos = orderPos;
    state.queueIndex = index;
    state.currentTrack = tracks[index];
    state.isPlaying = true;
    state.error = null;
    state.position = 0;
    state.duration = tracks[index].durationSeconds || 0;
    state.seekNonce += 1;
    await loadCurrent({ startPosition: 0 });
  }

  async function toggle() {
    if (!state.currentTrack) return;
    if (state.isPlaying) {
      syncPosition();
      state.isPlaying = false;
      state.isLoading = false;
      if (stbPending) stbPending.paused = true;
      if (state.output?.type === 'stb') mpv?.setPaused(true);
      broadcastFull();
      return;
    }
    state.isPlaying = true;
    state.error = null;
    if (!state.output || !outputIsDeviceAlive()) {
      state.output = defaultOutputFor(null);
      if (!state.output) {
        state.isPlaying = false;
        throw new Error('Tidak ada output audio yang tersedia.');
      }
    }
    const out = state.output;
    const ended = isAtEnd();
    if (out.type === 'stb') {
      if (!mpv || mpv.isIdle() || ended) {
        await loadCurrent({ startPosition: ended ? 0 : state.position });
        return;
      }
      stbPending = null;
      mpv.setPaused(false);
      state.isLoading = false;
      lastTickAt = Date.now();
      broadcastFull();
      schedulePrefetch();
      return;
    }
    if (out.type === 'device') {
      if (ended) {
        await loadCurrent({ startPosition: 0 });
        return;
      }
      state.isLoading = true;
      lastTickAt = Date.now();
      broadcastFull();
      return;
    }
    await loadCurrent({ startPosition: state.position });
  }

  async function jumpTo(orderPos) {
    const pos = Number.parseInt(orderPos, 10);
    if (!Number.isInteger(pos) || pos < 0 || pos >= state.order.length) return;
    clearPrefetch();
    syncPosition();
    state.isPlaying = true;
    setCurrentByOrderPos(pos);
    await loadCurrent({ startPosition: 0 });
  }

  async function next({ natural = false } = {}) {
    if (!state.currentTrack) return;
    if (!natural) syncPosition();
    const target = nextTarget({
      orderPos: state.orderPos,
      orderLength: state.order.length,
      repeatMode: state.repeatMode,
      natural,
    });
    if (target.kind === 'repeat') {
      state.isPlaying = true;
      await loadCurrent({ startPosition: 0 });
      return;
    }
    if (target.kind === 'move') {
      clearPrefetch();
      if (natural) state.isPlaying = true;
      setCurrentByOrderPos(target.orderPos);
      await loadCurrent({ startPosition: 0 });
      return;
    }
    if (target.kind === 'stop') {
      clearPrefetch();
      state.isPlaying = false;
      state.isLoading = false;
      state.position = state.duration || state.position;
      broadcastFull();
    }
    // 'none' (next manual di lagu terakhir tanpa repeat all): tidak melakukan apa-apa
  }

  async function prev() {
    if (!state.currentTrack) return;
    syncPosition();
    const ended = isAtEnd();
    if (ended && !state.isPlaying) state.isPlaying = true;
    const target = prevTarget({
      orderPos: state.orderPos,
      orderLength: state.order.length,
      repeatMode: state.repeatMode,
      position: ended ? 0 : state.position,
    });
    if (target.kind === 'restart') {
      await seek(0);
      return;
    }
    if (target.kind === 'move') {
      clearPrefetch();
      setCurrentByOrderPos(target.orderPos);
      await loadCurrent({ startPosition: 0 });
    }
  }

  async function seek(rawPosition) {
    if (!state.currentTrack) return;
    syncPosition();
    let pos = Number(rawPosition);
    if (!Number.isFinite(pos)) return;
    const dur = state.duration || state.currentTrack.durationSeconds || 0;
    pos = Math.max(0, dur > 0 ? Math.min(pos, dur) : pos);
    const wasStbIdle = state.output?.type === 'stb' && mpv?.isIdle();
    state.position = pos;
    state.seekNonce += 1;
    state.error = null;
    lastTickAt = Date.now();
    if (state.output?.type === 'stb') {
      if (wasStbIdle || (state.isLoading && !stbPending)) {
        await loadCurrent({ startPosition: pos });
        return;
      }
      if (stbPending) stbPending.startPosition = pos;
      mpv?.seek(pos);
      broadcastFull();
      return;
    }
    broadcastFull();
  }

  async function retry() {
    if (!state.currentTrack) return;
    syncPosition();
    const pos = isAtEnd() ? 0 : state.position;
    state.isPlaying = true;
    await loadCurrent({ startPosition: pos, fresh: true });
  }

  async function setOutput(kind, entry, targetClientId = null) {
    if (kind !== 'stb' && kind !== 'device') throw new Error('Output tidak valid.');

    let target = null;
    if (kind === 'stb') {
      if (!serverAudioAvailable()) {
        const audioError = audioManager.getState().error;
        throw new Error(
          `Output Speaker Server tidak tersedia.${audioError ? ` ${audioError}` : ' Pastikan mpv terpasang dan perangkat audio server terdeteksi.'}`,
        );
      }
    } else {
      const requestedId =
        typeof targetClientId === 'string' && targetClientId.trim() ? targetClientId.trim() : entry.id;
      target = clients.get(requestedId);
      if (!target) throw new Error('Perangkat output tidak ditemukan atau sudah terputus.');
    }

    const newOut =
      kind === 'stb'
        ? { type: 'stb' }
        : { type: 'device', clientId: target.id, name: target.name || 'Perangkat' };
    const old = state.output;
    const same =
      old &&
      ((old.type === 'stb' && newOut.type === 'stb') ||
        (old.type === 'device' && newOut.type === 'device' && old.clientId === newOut.clientId));
    if (same) return;

    syncPosition();
    const pos = state.position;
    if (old?.type === 'stb' && newOut.type !== 'stb') {
      stbPending = null;
      mpv?.stop();
    }
    if (old?.type === 'device') {
      const previousTarget = clients.get(old.clientId);
      if (previousTarget && previousTarget !== target) previousTarget.needsActivation = false;
    }
    if (target) target.needsActivation = false;
    state.output = newOut;
    state.error = null;
    lastTickAt = Date.now();

    const track = state.currentTrack;
    if (!track) {
      state.isLoading = false;
      broadcastFull();
      return;
    }

    if (newOut.type === 'stb') {
      await loadCurrent({ startPosition: pos });
      return;
    }

    // Pindah ke browser target (bisa perangkat sendiri atau perangkat lain).
    if (!track.videoId) {
      loadSeq += 1;
      const seq = loadSeq;
      stbPending = null;
      state.isLoading = Boolean(state.isPlaying);
      state.streamNonce += 1;
      state.streamFresh = false;
      broadcastFull();
      try {
        const resolved = await ytdlp.resolveSpotifyTrack({
          spotifyId: track.spotifyId,
          title: track.title,
          artist: track.artist,
          durationSeconds: track.durationSeconds,
        });
        if (seq !== loadSeq) return;
        if (state.output?.type !== 'device' || state.output.clientId !== target.id) return;
        track.videoId = resolved.videoId;
        if (!state.duration && resolved.durationSeconds) state.duration = resolved.durationSeconds;
        applyLoudnessGains({ broadcast: false });
      } catch (err) {
        if (seq !== loadSeq) return;
        fail(`Gagal menemukan audio lagu di YouTube: ${err.message}`);
        return;
      }
    }

    state.isLoading = Boolean(state.isPlaying);
    state.streamNonce += 1;
    state.streamFresh = false;
    state.seekNonce += 1;
    lastTickAt = Date.now();
    broadcastFull();
  }

  /**
   * Terapkan perubahan perangkat audio server: restart mpv bila perangkat
   * efektif berubah, lalu lanjutkan lagu di posisi yang sama.
   */
  async function applyAudioChange(previous, next) {
    const deviceChanged = previous.effectiveDevice !== next.effectiveDevice;
    const availabilityChanged = previous.available !== next.available;
    if (!deviceChanged && !availabilityChanged) {
      broadcastCapabilities();
      return;
    }

    syncPosition();
    const pos = state.position;
    const track = state.currentTrack;
    const wasServerOutput = state.output?.type === 'stb';
    stbPending = null;

    if (mpv && typeof mpv.setAudioDevice === 'function') {
      const target = next.available ? next.effectiveDevice || 'null' : 'null';
      try {
        await mpv.setAudioDevice(target);
      } catch (err) {
        logger.warn?.(`[audio] gagal mengganti perangkat mpv: ${err.message}`);
      }
    }

    broadcastCapabilities();

    if (wasServerOutput) {
      if (!next.available || !mpv) {
        try {
          mpv?.stop?.();
        } catch {
          // abaikan
        }
        state.output = null;
        state.isPlaying = false;
        state.isLoading = false;
        state.error = next.error || 'Output Speaker Server tidak tersedia.';
        broadcastFull();
        return;
      }
      if (track) {
        state.error = null;
        await loadCurrent({ startPosition: pos });
        return;
      }
    }

    broadcastFull();
  }

  async function setAudioDevice(device) {
    let result;
    try {
      result = audioManager.select(device);
    } catch (err) {
      // Pastikan capabilities terbaru tetap tersebar meski pilihan ditolak.
      broadcastCapabilities();
      throw err;
    }
    const previous = result?.previous || audioManager.getState();
    const next = result?.state || audioManager.getState();
    await applyAudioChange(previous, next);
  }

  async function refreshAudioDevices() {
    const result = audioManager.refresh();
    const previous = result?.previous || audioManager.getState();
    const next = result?.state || audioManager.getState();
    await applyAudioChange(previous, next);
    return capabilities();
  }

  async function setVolume(rawVolume) {
    const v = Number(rawVolume);
    if (!Number.isFinite(v)) return;
    syncPosition();
    state.volume = clamp(Math.round(v), 0, 100);
    store.updateSettings({ volume: state.volume });
    if (state.output?.type === 'stb') mpv?.setVolume(effectiveVolume());
    broadcastFull();
  }

  async function toggleMute() {
    state.muted = !state.muted;
    store.updateSettings({ muted: state.muted });
    if (state.output?.type === 'stb') mpv?.setVolume(effectiveVolume());
    broadcastFull();
  }

  async function toggleShuffle() {
    const res = toggleShuffleOrder(
      {
        length: state.queue.length,
        queueIndex: state.queueIndex,
        order: state.order,
        shuffle: state.shuffle,
      },
      rng,
    );
    state.shuffle = res.shuffle;
    state.order = res.order;
    state.orderPos = res.orderPos;
    state.queueIndex = res.orderPos >= 0 ? res.order[res.orderPos] : state.queueIndex;
    broadcastFull();
    kickLoudness();
  }

  async function cycleRepeat() {
    state.repeatMode = cycleRepeatMode(state.repeatMode);
    broadcastFull();
  }

  // ── Event dari output ────────────────────────────────────────────────────
  function onMpvFileLoaded() {
    const pending = stbPending;
    if (!pending) return;
    if (state.output?.type !== 'stb') return;
    if (!state.currentTrack || state.currentTrack.uid !== pending.uid) return;
    stbPending = null;
    if (pending.startPosition > 0.3) {
      mpv?.seek(pending.startPosition);
      state.position = pending.startPosition;
    } else {
      state.position = 0;
    }
    const dur = mpv?.getDuration?.();
    if (Number.isFinite(dur) && dur > 0) state.duration = dur;
    state.isLoading = false;
    state.error = null;
    lastTickAt = Date.now();
    broadcastFull();
    if (state.isPlaying) schedulePrefetch();
  }

  function onMpvEnded() {
    if (state.output?.type !== 'stb') return;
    if (stbPending) return; // file lama dihentikan saat ganti lagu
    handleNaturalEnd('stb');
  }

  function onMpvError(message) {
    if (state.output?.type !== 'stb') {
      logger.warn?.(`[mpv] ${message}`);
      return;
    }
    if (!state.currentTrack) return;
    fail(`Speaker Server: ${message}`);
  }

  function handleNaturalEnd(source) {
    if (!state.currentTrack) return;
    if (source === 'stb' && state.output?.type !== 'stb') return;
    if (source === 'device' && state.output?.type !== 'device') return;
    next({ natural: true }).catch((err) => {
      logger.error?.('[playback] natural next gagal:', err.message);
      fail(`Gagal melanjutkan lagu: ${err.message}`);
    });
  }

  function devicePlaying(entry, msg = {}) {
    const out = state.output;
    if (!out || out.type !== 'device' || out.clientId !== entry.id) return;
    if (!state.currentTrack || (msg.uid && msg.uid !== state.currentTrack.uid)) return;
    entry.needsActivation = false;
    if (!state.isPlaying) {
      broadcastFull();
      return;
    }
    state.isLoading = false;
    const pos = Number(msg.position);
    if (Number.isFinite(pos) && pos >= 0) state.position = pos;
    const dur = Number(msg.duration);
    if (Number.isFinite(dur) && dur > 0) state.duration = dur;
    state.error = null;
    lastTickAt = Date.now();
    broadcastFull();
    schedulePrefetch();
  }

  /** Browser target melaporkan autoplay diblokir dan menunggu gesture pengguna. */
  function deviceAudioBlocked(entry, msg = {}) {
    const out = state.output;
    if (!out || out.type !== 'device' || out.clientId !== entry.id) return;
    if (!state.currentTrack || (msg.uid && msg.uid !== state.currentTrack.uid)) return;
    if (entry.needsActivation) return;
    entry.needsActivation = true;
    broadcastFull();
  }

  function deviceError(entry, msg = {}) {
    const out = state.output;
    if (!out || out.type !== 'device' || out.clientId !== entry.id) return;
    if (!state.currentTrack || (msg.uid && msg.uid !== state.currentTrack.uid)) return;
    entry.needsActivation = false;
    fail(`Gagal memutar audio di perangkat ini: ${msg.message || 'audio error'}`);
  }

  function deviceEnded(entry, msg = {}) {
    const out = state.output;
    if (!out || out.type !== 'device' || out.clientId !== entry.id) return;
    if (!state.currentTrack || msg.uid !== state.currentTrack.uid) return;
    handleNaturalEnd('device');
  }

  // ── Client / WebSocket ───────────────────────────────────────────────────
  function registerClient(conn) {
    connSeq += 1;
    const id = `c_${connSeq}_${Math.random().toString(36).slice(2, 8)}`;
    const entry = { id, name: 'Perangkat', conn, needsActivation: false };
    clients.set(id, entry);
    return entry;
  }

  function sendWelcome(entry) {
    try {
      entry.conn.send({
        type: 'welcome',
        connectionId: entry.id,
        capabilities: capabilities(),
      });
    } catch {
      // abaikan
    }
  }

  function unregisterClient(entry) {
    const current = clients.get(entry.id);
    if (!current || current.conn !== entry.conn) return;
    clients.delete(entry.id);
    const out = state.output;
    if (out?.type === 'device' && out.clientId === entry.id) {
      syncPosition();
      loadSeq += 1;
      stbPending = null;
      clearPrefetch();
      state.isPlaying = false;
      state.isLoading = false;
      state.output = null;
      state.error = null;
      state.updatedAt = Date.now();
    }
    broadcastFull();
  }

  async function dispatchAction(entry, action) {
    if (!action || typeof action !== 'object') throw new Error('Aksi tidak valid.');
    switch (action.type) {
      case 'play':
        await play(action.tracks, action.index, entry);
        break;
      case 'toggle':
        await toggle();
        break;
      case 'next':
        await next({ natural: false });
        break;
      case 'prev':
        await prev();
        break;
      case 'seek':
        await seek(action.position);
        break;
      case 'retry':
        await retry();
        break;
      case 'setOutput':
        await setOutput(action.output, entry, action.targetClientId);
        break;
      case 'setAudioDevice':
        await setAudioDevice(action.device);
        break;
      case 'setVolume':
        await setVolume(action.volume);
        break;
      case 'toggleMute':
        await toggleMute();
        break;
      case 'toggleShuffle':
        await toggleShuffle();
        break;
      case 'cycleRepeat':
        await cycleRepeat();
        break;
      case 'jump':
        await jumpTo(action.orderPos);
        break;
      default:
        throw new Error(`Aksi tidak dikenal: ${action.type}`);
    }
  }

  async function handleMessage(entry, msg) {
    if (!msg || typeof msg !== 'object') return;
    const type = msg.type;
    if (type === 'hello') {
      const name = String(msg.name || '').replace(/\s+/g, ' ').trim().slice(0, 48) || 'Perangkat';
      const cur = clients.get(entry.id);
      if (cur) cur.name = name;
      if (state.output?.type === 'device' && state.output.clientId === entry.id) {
        state.output.name = name;
      }
      broadcastFull();
      return;
    }
    if (type === 'action') {
      try {
        await dispatchAction(entry, msg.action);
      } catch (err) {
        logger.warn?.(`[action] ${msg.action?.type}: ${err.message}`);
        sendError(entry.conn, err.message);
      }
      return;
    }
    if (type === 'devicePlaying') {
      devicePlaying(entry, msg);
      return;
    }
    if (type === 'deviceAudioBlocked') {
      deviceAudioBlocked(entry, msg);
      return;
    }
    if (type === 'deviceError') {
      deviceError(entry, msg);
      return;
    }
    if (type === 'deviceEnded') {
      deviceEnded(entry, msg);
      return;
    }
    if (type === 'ping') {
      try {
        entry.conn.send({ type: 'pong', t: msg.t });
      } catch {
        // abaikan
      }
    }
  }

  // ── Timer tick ───────────────────────────────────────────────────────────
  const tickTimer = setInterval(() => {
    if (shuttingDown) return;
    if (!state.currentTrack || !state.isPlaying || state.isLoading) return;
    if (state.output?.type === 'stb' && (!mpv || mpv.isIdle())) {
      // mpv mungkin sudah selesai tapi event end-file terlewat; biarkan event menangani.
      return;
    }
    broadcastTick();
  }, TICK_MS);
  tickTimer.unref?.();

  if (mpv) {
    mpv.on('fileLoaded', onMpvFileLoaded);
    mpv.on('ended', onMpvEnded);
    mpv.on('mpvError', onMpvError);
  }

  async function shutdown() {
    shuttingDown = true;
    clearInterval(tickTimer);
    clearPrefetch();
    if (loudnessRetryTimer) {
      clearTimeout(loudnessRetryTimer);
      loudnessRetryTimer = null;
    }
    try {
      loudness?.shutdown?.();
    } catch (err) {
      logger.warn?.(`[loudness] gagal menghentikan layanan: ${err.message}`);
    }
    broadcastFull();
  }

  return {
    state,
    registerClient,
    sendWelcome,
    unregisterClient,
    handleMessage,
    capabilities,
    setAudioDevice,
    refreshAudioDevices,
    getState: () => publicState(state),
    handleNaturalEnd,
    shutdown,
  };
}
