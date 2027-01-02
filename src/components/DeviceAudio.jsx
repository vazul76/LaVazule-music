import { useEffect, useRef } from 'react';
import { useAppStore, sendDeviceEvent } from '../store/appStore.js';
import { setDeviceController } from '../lib/deviceAudio.js';

function isSelfTarget(pb, connectionId) {
  return Boolean(
    pb && connectionId && pb.output?.type === 'device' && pb.output.clientId === connectionId,
  );
}

function normalizeGainDb(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(12, Math.max(-30, n));
}

function gainMultiplier(value) {
  return 10 ** (normalizeGainDb(value) / 20);
}

function resumeAudioContext(graph) {
  const ctx = graph?.ctx;
  if (!ctx || ctx.state === 'running') return;
  try {
    const p = ctx.resume();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {
    // abaikan
  }
}

function ensureAudioGraph(graph, audio) {
  if (graph.gain) return graph.gain;
  const AudioCtx = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
  if (!AudioCtx) return null;
  let ctx = null;
  try {
    ctx = new AudioCtx();
    const source = ctx.createMediaElementSource(audio);
    const gain = ctx.createGain();
    gain.gain.value = 1;
    source.connect(gain);
    gain.connect(ctx.destination);
    graph.ctx = ctx;
    graph.source = source;
    graph.gain = gain;
    graph.target = null;
    audio.volume = 1;
    audio.muted = false;
    return gain;
  } catch {
    if (ctx) {
      try {
        ctx.close();
      } catch {
        // abaikan
      }
    }
    return null;
  }
}

function applyVolume(audio, pb, graph, { silent = false, immediate = false } = {}) {
  const vRaw = Number(pb.volume);
  const volume = Number.isFinite(vRaw) ? Math.min(1, Math.max(0, vRaw / 100)) : 0.7;
  const norm = gainMultiplier(pb.currentTrack?.gainDb);
  const muted = Boolean(pb.muted);
  const gainNode = ensureAudioGraph(graph, audio);

  if (gainNode) {
    const target = silent || muted ? 0 : volume * norm;
    const param = gainNode.gain;
    if (immediate) {
      try {
        param.cancelScheduledValues?.(graph.ctx.currentTime);
      } catch {
        // abaikan
      }
      param.value = target;
      graph.target = target;
    } else if (graph.target === null || Math.abs(graph.target - target) > 0.0005) {
      graph.target = target;
      try {
        param.setTargetAtTime(target, graph.ctx.currentTime, 0.04);
      } catch {
        param.value = target;
      }
    }
    audio.volume = 1;
    audio.muted = false;
    if (!silent) resumeAudioContext(graph);
    return;
  }

  // Fallback browser tanpa Web Audio: tetap dukung atenuasi lewat volume native.
  if (silent) {
    audio.muted = false;
    audio.volume = 0;
    return;
  }
  audio.muted = muted;
  audio.volume = Math.min(1, Math.max(0, volume * norm));
}

function clampSeek(audio, pos) {
  let target = Math.max(0, Number(pos) || 0);
  const d = Number(audio.duration);
  if (Number.isFinite(d) && d > 0) target = Math.min(target, Math.max(0, d - 0.05));
  return target;
}

const MEDIA_ERROR_TEXT = {
  1: 'Pemutaran dibatalkan.',
  2: 'Gangguan jaringan saat mengambil audio.',
  3: 'Audio tidak dapat didekode.',
  4: 'Sumber audio tidak didukung atau gagal dimuat.',
};

/**
 * Elemen <audio> tersembunyi untuk output "Perangkat ini".
 * Hanya browser yang sedang menjadi output aktif yang memuat & memutar audio.
 */
export default function DeviceAudio() {
  const playback = useAppStore((s) => s.playback);
  const connectionId = useAppStore((s) => s.connectionId);
  const audioRef = useRef(null);
  const graphRef = useRef({ ctx: null, source: null, gain: null, target: null });

  // `${uid}:${streamNonce}` untuk sumber normal, `prime:${uid}` untuk hasil priming.
  const loadedKeyRef = useRef(null);
  const seekNonceRef = useRef(null);
  const pendingSeekRef = useRef(null);
  const primeRef = useRef(null);
  const latestRef = useRef({ playback, connectionId });
  latestRef.current = { playback, connectionId };

  function reportPlaying() {
    const audio = audioRef.current;
    const cur = latestRef.current;
    const pb = cur.playback;
    const track = pb.currentTrack;
    if (!audio || !track || !isSelfTarget(pb, cur.connectionId)) return;
    const key = loadedKeyRef.current;
    if (!key) return;
    if (key !== `prime:${track.uid}` && !key.startsWith(`${track.uid}:`)) return;
    sendDeviceEvent('devicePlaying', {
      uid: track.uid,
      position: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
      ...(Number.isFinite(audio.duration) && audio.duration > 0
        ? { duration: audio.duration }
        : {}),
    });
  }

  function reportBlocked() {
    const cur = latestRef.current;
    const track = cur.playback.currentTrack;
    if (!track || !isSelfTarget(cur.playback, cur.connectionId)) return;
    sendDeviceEvent('deviceAudioBlocked', { uid: track.uid });
  }

  function tryPlay(audio) {
    const cur = latestRef.current;
    if (!audio || !isSelfTarget(cur.playback, cur.connectionId) || !cur.playback.isPlaying) return;
    if (!loadedKeyRef.current) return;
    ensureAudioGraph(graphRef.current, audio);
    resumeAudioContext(graphRef.current);
    let p;
    try {
      p = audio.play();
    } catch (err) {
      useAppStore.getState().pushToast(`Gagal memutar audio di perangkat ini: ${err.message}`, 'error');
      return;
    }
    if (p && typeof p.catch === 'function') {
      p.catch((err) => {
        const name = err?.name || '';
        if (name === 'AbortError') return;
        const now = latestRef.current;
        if (!isSelfTarget(now.playback, now.connectionId)) return;
        if (name === 'NotAllowedError') {
          useAppStore.getState().setDeviceNeedsGesture(true);
          reportBlocked();
          return;
        }
        const uid = now.playback.currentTrack?.uid;
        if (uid) {
          sendDeviceEvent('deviceError', {
            uid,
            message: err?.message || 'Browser menolak memutar audio.',
          });
        }
      });
    }
  }

  /**
   * Mulai audio secara sinkron di dalam gesture klik "Perangkat ini".
   * Audio diputar dengan volume 0 sampai server mengonfirmasi output = device.
   */
  function prime() {
    const audio = audioRef.current;
    const cur = latestRef.current;
    const pb = cur.playback;
    const track = pb.currentTrack;
    if (!audio || !track?.videoId || !pb.isPlaying) return false;
    try {
      audio.pause();
      audio.preload = 'auto';
      audio.src = `/api/stream/${encodeURIComponent(track.videoId)}?prime=${Date.now()}`;
      ensureAudioGraph(graphRef.current, audio);
      resumeAudioContext(graphRef.current);
      applyVolume(audio, pb, graphRef.current, { silent: true, immediate: true });
      loadedKeyRef.current = `prime:${track.uid}`;
      primeRef.current = { uid: track.uid, videoId: track.videoId };
      seekNonceRef.current = pb.seekNonce;
      pendingSeekRef.current = Math.max(0, Number(pb.position) || 0);
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err) => {
          if (err?.name === 'NotAllowedError') {
            useAppStore.getState().setDeviceNeedsGesture(true);
            reportBlocked();
          }
        });
      }
      return true;
    } catch {
      return false;
    }
  }

  function resume() {
    const audio = audioRef.current;
    const cur = latestRef.current;
    const pb = cur.playback;
    const track = pb.currentTrack;
    if (!audio || !track) return false;
    const key = loadedKeyRef.current;
    if (key && (key === `prime:${track.uid}` || key.startsWith(`${track.uid}:`))) {
      ensureAudioGraph(graphRef.current, audio);
      resumeAudioContext(graphRef.current);
      applyVolume(audio, pb, graphRef.current);
      try {
        const p = audio.play();
        if (p && typeof p.then === 'function') {
          p.then(() => useAppStore.getState().setDeviceNeedsGesture(false)).catch((err) => {
            if (err?.name === 'NotAllowedError') {
              useAppStore.getState().setDeviceNeedsGesture(true);
              reportBlocked();
            }
          });
        }
        return true;
      } catch {
        return false;
      }
    }
    return prime();
  }

  // Daftarkan controller untuk OutputMenu & banner gesture.
  useEffect(() => {
    const unregister = setDeviceController({ prime, resume });
    const audio = audioRef.current;
    return () => {
      unregister();
      if (audio) {
        try {
          audio.pause();
          audio.removeAttribute('src');
          audio.load();
        } catch {
          // abaikan
        }
      }
      loadedKeyRef.current = null;
      primeRef.current = null;
      seekNonceRef.current = null;
      pendingSeekRef.current = null;
      const graph = graphRef.current;
      try {
        graph.ctx?.close?.();
      } catch {
        // abaikan
      }
      graphRef.current = { ctx: null, source: null, gain: null, target: null };
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sinkronisasi state server → elemen <audio>.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const track = playback.currentTrack;
    const selfOut = isSelfTarget(playback, connectionId);

    if (!selfOut) {
      if (!audio.paused) audio.pause();
      if (loadedKeyRef.current) {
        loadedKeyRef.current = null;
        primeRef.current = null;
        seekNonceRef.current = null;
        pendingSeekRef.current = null;
        audio.removeAttribute('src');
        try {
          audio.load();
        } catch {
          // abaikan
        }
      }
      if (useAppStore.getState().deviceNeedsGesture) {
        useAppStore.getState().setDeviceNeedsGesture(false);
      }
      return;
    }

    if (!track?.videoId) return;

    const key = `${track.uid}:${playback.streamNonce}`;

    // Sumber yang sama: hanya sinkronkan volume, pause/play, dan seek.
    if (loadedKeyRef.current === key) {
      applyVolume(audio, playback, graphRef.current);
      if (seekNonceRef.current !== playback.seekNonce) {
        seekNonceRef.current = playback.seekNonce;
        const pos = clampSeek(audio, playback.position);
        if (audio.readyState >= 1) {
          try {
            audio.currentTime = pos;
          } catch {
            pendingSeekRef.current = pos;
          }
        } else {
          pendingSeekRef.current = pos;
        }
      }
      if (playback.isPlaying) {
        if (audio.paused) tryPlay(audio);
        else if (playback.isLoading) reportPlaying();
      } else if (!audio.paused) {
        audio.pause();
      }
      return;
    }

    // Adopsi audio hasil priming (diputar volume 0 di dalam gesture klik).
    const primeKey = `prime:${track.uid}`;
    if (
      loadedKeyRef.current === primeKey &&
      primeRef.current?.uid === track.uid &&
      primeRef.current?.videoId === track.videoId
    ) {
      loadedKeyRef.current = key;
      primeRef.current = null;
      seekNonceRef.current = playback.seekNonce;
      const pos = clampSeek(audio, playback.position);
      if (audio.readyState >= 1) {
        try {
          audio.currentTime = pos;
        } catch {
          pendingSeekRef.current = pos;
        }
      } else {
        pendingSeekRef.current = pos;
      }
      applyVolume(audio, playback, graphRef.current);
      if (playback.isPlaying) {
        if (audio.paused) tryPlay(audio);
        else if (playback.isLoading) reportPlaying();
      } else {
        audio.pause();
      }
      return;
    }

    // Muat sumber baru.
    primeRef.current = null;
    loadedKeyRef.current = key;
    seekNonceRef.current = playback.seekNonce;
    const startPos = Math.max(0, Number(playback.position) || 0);
    pendingSeekRef.current = startPos;
    audio.pause();
    audio.preload = 'auto';
    audio.src = `/api/stream/${encodeURIComponent(track.videoId)}?n=${playback.streamNonce}${
      playback.streamFresh ? '&fresh=1' : ''
    }`;
    applyVolume(audio, playback, graphRef.current);
    try {
      audio.load();
    } catch {
      // abaikan
    }
    if (playback.isPlaying && startPos < 0.2) {
      tryPlay(audio);
    }
    // Jika startPos > 0, onLoadedMetadata akan seek lalu memanggil tryPlay.
  }, [playback, connectionId]);

  const handleLoadedMetadata = () => {
    const audio = audioRef.current;
    if (!audio) return;
    const pending = pendingSeekRef.current;
    if (pending !== null && pending !== undefined) {
      pendingSeekRef.current = null;
      if (pending > 0.05) {
        try {
          audio.currentTime = clampSeek(audio, pending);
        } catch {
          // abaikan
        }
      }
    }
    const cur = latestRef.current;
    if (isSelfTarget(cur.playback, cur.connectionId) && cur.playback.isPlaying) {
      tryPlay(audio);
    }
  };

  const handlePlaying = () => {
    const cur = latestRef.current;
    if (!isSelfTarget(cur.playback, cur.connectionId)) return;
    if (useAppStore.getState().deviceNeedsGesture) {
      useAppStore.getState().setDeviceNeedsGesture(false);
    }
    reportPlaying();
  };

  const handleEnded = () => {
    const cur = latestRef.current;
    const track = cur.playback.currentTrack;
    if (!track || !isSelfTarget(cur.playback, cur.connectionId)) return;
    const key = loadedKeyRef.current;
    if (!key) return;
    sendDeviceEvent('deviceEnded', { uid: track.uid });
  };

  const handleError = () => {
    const audio = audioRef.current;
    const cur = latestRef.current;
    const track = cur.playback.currentTrack;
    if (!audio || !audio.error || !track) return;
    if (!isSelfTarget(cur.playback, cur.connectionId)) return;
    const key = loadedKeyRef.current;
    if (!key) return;
    const message = MEDIA_ERROR_TEXT[audio.error.code] || `Gagal memuat audio (kode ${audio.error.code}).`;
    sendDeviceEvent('deviceError', { uid: track.uid, message });
  };

  return (
    <audio
      ref={audioRef}
      className="hidden"
      preload="auto"
      onLoadedMetadata={handleLoadedMetadata}
      onPlaying={handlePlaying}
      onEnded={handleEnded}
      onError={handleError}
    />
  );
}
