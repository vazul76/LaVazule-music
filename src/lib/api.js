export class ApiError extends Error {
  constructor(message, status = 0, code = '') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch(path, { method = 'GET', body, signal, skipAuthEvent = false } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('Tidak dapat terhubung ke server.', 0, 'NETWORK');
  }
  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    if (res.status === 401 && !skipAuthEvent) {
      window.dispatchEvent(new CustomEvent('lavazule:unauthorized'));
    }
    throw new ApiError(data?.error || `Permintaan gagal (HTTP ${res.status})`, res.status, data?.code || '');
  }
  return data;
}

export const api = {
  health: () => apiFetch('/api/health'),
  authStatus: () => apiFetch('/api/auth/status'),
  login: (passcode) =>
    apiFetch('/api/auth/login', { method: 'POST', body: { passcode }, skipAuthEvent: true }),
  logout: () => apiFetch('/api/auth/logout', { method: 'POST', body: {} }),

  audioDevices: () => apiFetch('/api/audio/devices'),
  refreshAudioDevices: () => apiFetch('/api/audio/refresh', { method: 'POST', body: {} }),

  search: (q, limit = 20, signal) =>
    apiFetch(`/api/search?${new URLSearchParams({ q, limit: String(limit) })}`, { signal }),

  getPlaylists: () => apiFetch('/api/playlists'),
  createPlaylist: (name) => apiFetch('/api/playlists', { method: 'POST', body: { name } }),
  updatePlaylist: (id, patch) =>
    apiFetch(`/api/playlists/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),
  deletePlaylist: (id) =>
    apiFetch(`/api/playlists/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  addTrackToPlaylist: (id, track) =>
    apiFetch(`/api/playlists/${encodeURIComponent(id)}/tracks`, { method: 'POST', body: { track } }),
  removeTrackFromPlaylist: (id, entryId) =>
    apiFetch(
      `/api/playlists/${encodeURIComponent(id)}/tracks/${encodeURIComponent(entryId)}`,
      { method: 'DELETE' },
    ),
  importPlaylist: (url, name) =>
    apiFetch('/api/import', { method: 'POST', body: { url, ...(name ? { name } : {}) } }),
  refreshPlaylist: (id) =>
    apiFetch(`/api/playlists/${encodeURIComponent(id)}/refresh`, { method: 'POST', body: {} }),
};
