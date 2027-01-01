export function formatTime(seconds, { dash = false } = {}) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n < 0) return dash ? '--:--' : '0:00';
  const s = Math.floor(n);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function formatDurationLong(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (!s) return '0 menit';
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  if (h > 0) return m > 0 ? `${h} jam ${m} menit` : `${h} jam`;
  if (m > 0) return `${m} menit`;
  return `${s} detik`;
}

export function totalDuration(tracks = []) {
  return tracks.reduce((sum, t) => sum + (Number(t?.durationSeconds) || 0), 0);
}

export function trackCover(track) {
  if (!track) return '';
  return track.coverUrl || track.thumbUrl || '';
}

export function trackThumb(track) {
  if (!track) return '';
  return track.thumbUrl || track.coverUrl || '';
}

export function sortPlaylists(playlists = []) {
  const pinned = playlists.filter((p) => p.pinned);
  const rest = playlists.filter((p) => !p.pinned);
  return [...pinned, ...rest];
}

export function formatUptime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  if (s < 60) return `${s} detik`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} menit`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} jam ${m % 60} menit`;
  return `${Math.floor(h / 24)} hari ${h % 24} jam`;
}

export function sourceLabel(source) {
  if (!source) return '';
  if (source.type === 'spotify') return 'Spotify';
  if (source.type === 'youtube') return 'YouTube';
  return '';
}

/** Nama perangkat; beri nomor bila beberapa koneksi memakai nama yang sama. */
export function clientDisplayName(client, clients = []) {
  const name = String(client?.name || 'Perangkat').trim() || 'Perangkat';
  if (!client || !Array.isArray(clients) || clients.length === 0) return name;
  const sameName = clients
    .filter((c) => (String(c?.name || 'Perangkat').trim() || 'Perangkat') === name)
    .slice()
    .sort((a, b) =>
      String(a?.id || '').localeCompare(String(b?.id || ''), undefined, { numeric: true }),
    );
  if (sameName.length <= 1) return name;
  const index = sameName.findIndex((c) => c?.id === client.id);
  return index >= 0 ? `${name} (${index + 1})` : name;
}

export function outputLabel(output, connectionId, clients = []) {
  if (!output) return 'Belum dipilih';
  if (output.type === 'stb') return 'Speaker Server';
  if (output.type === 'device') {
    if (output.clientId === connectionId) return 'Perangkat ini';
    const target = Array.isArray(clients) ? clients.find((c) => c?.id === output.clientId) : null;
    return target ? clientDisplayName(target, clients) : output.name || 'Perangkat lain';
  }
  return 'Belum dipilih';
}

export const EMPTY_CAPABILITIES = {
  serverAudioEnabled: false,
  serverAudioAvailable: false,
  stbAvailable: false,
  audioDevice: 'null',
  audioDeviceSelection: 'null',
  audioDevices: [],
  audioDeviceError: null,
};

/** Ambil status Speaker Server, mendukung alias lama `stbAvailable`. */
export function getServerAudio(capabilities, fallback = null) {
  const caps = capabilities && typeof capabilities === 'object' ? capabilities : fallback || {};
  return {
    enabled: Boolean(caps.serverAudioEnabled),
    available: Boolean(caps.serverAudioAvailable ?? caps.stbAvailable),
    device: caps.audioDevice || 'null',
    selection: caps.audioDeviceSelection || 'null',
    devices: Array.isArray(caps.audioDevices) ? caps.audioDevices : [],
    error: caps.audioDeviceError || null,
  };
}

export function audioDeviceLabel(id, devices = []) {
  if (!id || id === 'null') return 'Tidak ada';
  const device = Array.isArray(devices) ? devices.find((d) => d && d.id === id) : null;
  if (!device) return id;
  return device.label && device.label !== device.id ? device.label : device.id;
}
