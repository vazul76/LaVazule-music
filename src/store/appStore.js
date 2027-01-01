import { create } from 'zustand';
import { getDeviceName } from '../lib/deviceName.js';
import { EMPTY_CAPABILITIES } from '../lib/format.js';

export const EMPTY_PLAYBACK = {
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
  volume: 70,
  muted: false,
  output: null,
  updatedAt: 0,
};

function mergeCapabilities(current, next) {
  if (!next || typeof next !== 'object') return current;
  const merged = { ...EMPTY_CAPABILITIES, ...current, ...next };
  // Kompatibilitas payload lama yang hanya mengirim alias `stbAvailable`.
  if (next.serverAudioAvailable === undefined && next.stbAvailable !== undefined) {
    merged.serverAudioAvailable = Boolean(next.stbAvailable);
  }
  if (next.serverAudioEnabled === undefined && next.stbAvailable !== undefined) {
    merged.serverAudioEnabled = Boolean(next.stbAvailable);
  }
  if (next.stbAvailable === undefined && next.serverAudioAvailable !== undefined) {
    merged.stbAvailable = Boolean(next.serverAudioAvailable);
  }
  if (next.audioDeviceSelection === undefined && next.audioDevice !== undefined) {
    merged.audioDeviceSelection = next.audioDevice || 'null';
  }
  return merged;
}

let toastSeq = 0;
let socket = null;
let reconnectTimer = null;
let manualClose = false;
let deviceName = 'Perangkat';

export const useAppStore = create((set, get) => ({
  wsStatus: 'connecting',
  connectionId: null,
  capabilities: { ...EMPTY_CAPABILITIES },
  playback: EMPTY_PLAYBACK,
  clients: [],
  deviceNeedsGesture: false,
  toasts: [],

  setWsStatus: (wsStatus) => set({ wsStatus }),

  setConnectionMeta: ({ connectionId, capabilities }) =>
    set((s) => ({
      connectionId,
      capabilities: mergeCapabilities(s.capabilities, capabilities),
    })),

  setCapabilities: (capabilities) =>
    set((s) => ({ capabilities: mergeCapabilities(s.capabilities, capabilities) })),

  setStateFromServer: (playback, clients, capabilities) =>
    set((s) => {
      const selfOutput =
        playback.output?.type === 'device' && playback.output.clientId === s.connectionId;
      return {
        playback: { ...EMPTY_PLAYBACK, ...playback },
        clients: Array.isArray(clients) ? clients : s.clients,
        ...(capabilities ? { capabilities: mergeCapabilities(s.capabilities, capabilities) } : {}),
        deviceNeedsGesture: selfOutput ? s.deviceNeedsGesture : false,
      };
    }),

  applyTick: ({ position, duration, isPlaying, isLoading }) =>
    set((s) => ({
      playback: {
        ...s.playback,
        ...(Number.isFinite(position) ? { position } : {}),
        ...(Number.isFinite(duration) && duration > 0 ? { duration } : {}),
        ...(typeof isPlaying === 'boolean' ? { isPlaying } : {}),
        ...(typeof isLoading === 'boolean' ? { isLoading } : {}),
      },
    })),

  setDeviceNeedsGesture: (v) => set({ deviceNeedsGesture: Boolean(v) }),

  pushToast: (message, kind = 'info', ttl = 4500) => {
    if (!message) return;
    toastSeq += 1;
    const id = toastSeq;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, message: String(message), kind }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, ttl);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  handleSocketMessage: (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'welcome') {
      get().setConnectionMeta(msg);
      return;
    }
    if (msg.type === 'capabilities') {
      get().setCapabilities(msg.capabilities);
      return;
    }
    if (msg.type === 'state') {
      get().setStateFromServer(msg.state, msg.clients, msg.capabilities);
      return;
    }
    if (msg.type === 'tick') {
      get().applyTick(msg);
      return;
    }
    if (msg.type === 'error') {
      get().pushToast(msg.message || 'Terjadi kesalahan.', 'error');
      return;
    }
    if (msg.type === 'pong') {
      // abaikan
    }
  },
}));

function wsUrl() {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export function connectPlaybackSocket(name) {
  deviceName = name || getDeviceName();
  manualClose = false;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'hello', name: deviceName }));
    }
    return;
  }
  useAppStore.setState({ wsStatus: 'connecting' });

  let ws;
  try {
    ws = new WebSocket(wsUrl());
  } catch {
    useAppStore.setState({ wsStatus: 'closed' });
    scheduleReconnect();
    return;
  }
  socket = ws;

  ws.onopen = () => {
    if (socket !== ws) return;
    useAppStore.setState({ wsStatus: 'open' });
    ws.send(JSON.stringify({ type: 'hello', name: deviceName }));
  };
  ws.onmessage = (ev) => {
    if (socket !== ws) return;
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    useAppStore.getState().handleSocketMessage(msg);
  };
  ws.onerror = () => {
    // onclose akan menangani reconnect
  };
  ws.onclose = () => {
    if (socket === ws) {
      socket = null;
      useAppStore.setState({ wsStatus: 'closed' });
    }
    if (!manualClose) scheduleReconnect();
  };
}

function scheduleReconnect() {
  if (manualClose) return;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!manualClose) connectPlaybackSocket(deviceName);
  }, 1500);
}

export function disconnectPlaybackSocket() {
  manualClose = true;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (socket) {
    const ws = socket;
    socket = null;
    try {
      ws.onclose = null;
      ws.close();
    } catch {
      // abaikan
    }
  }
  useAppStore.setState({ wsStatus: 'closed' });
}

export function sendAction(type, payload = {}) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    useAppStore.getState().pushToast('Koneksi ke server terputus. Mencoba menyambung ulang...', 'error');
    return false;
  }
  try {
    socket.send(JSON.stringify({ type: 'action', action: { type, ...payload } }));
    return true;
  } catch {
    useAppStore.getState().pushToast('Gagal mengirim aksi ke server.', 'error');
    return false;
  }
}

export function sendDeviceEvent(type, payload = {}) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  try {
    socket.send(JSON.stringify({ type, ...payload }));
    return true;
  } catch {
    return false;
  }
}
