import fs from 'node:fs';
import path from 'node:path';
import {
  sanitizeTrack,
  newEntryId,
  newPlaylistId,
  MAX_PLAYLIST_TRACKS,
} from './tracks.js';

function clone(v) {
  return structuredClone(v);
}

function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

function readJson(file, fallback, logger) {
  if (!fs.existsSync(file)) return fallback;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed ?? fallback;
  } catch (err) {
    logger?.warn?.(`[store] Gagal membaca ${path.basename(file)}: ${err.message}`);
    try {
      fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
    } catch {
      // abaikan
    }
    return fallback;
  }
}

export function createStore({ dataDir, logger = console }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const playlistsFile = path.join(dataDir, 'playlists.json');
  const settingsFile = path.join(dataDir, 'settings.json');

  const rawPlaylists = readJson(playlistsFile, { version: 1, playlists: [] }, logger);
  let playlists = Array.isArray(rawPlaylists?.playlists) ? rawPlaylists.playlists : [];
  // Pastikan bentuk data valid
  playlists = playlists
    .filter((p) => p && typeof p === 'object' && typeof p.id === 'string')
    .map((p) => ({
      id: p.id,
      name: String(p.name || 'Playlist').slice(0, 80),
      description: String(p.description || '').slice(0, 300),
      pinned: Boolean(p.pinned),
      source: p.source && typeof p.source === 'object' ? p.source : null,
      coverUrl: typeof p.coverUrl === 'string' ? p.coverUrl : '',
      tracks: Array.isArray(p.tracks)
        ? p.tracks
            .map((t) => sanitizeTrack(t, { keepEntryId: true }))
            .filter(Boolean)
            .map((t) => ({ ...t, entryId: t.entryId || newEntryId() }))
        : [],
      createdAt: p.createdAt || new Date().toISOString(),
      updatedAt: p.updatedAt || new Date().toISOString(),
    }));

  const rawSettings = readJson(settingsFile, { version: 1 }, logger);
  const savedAudioDevice =
    typeof rawSettings?.audioDevice === 'string' ? rawSettings.audioDevice.trim().slice(0, 200) : '';
  let settings = {
    volume: Number.isFinite(Number(rawSettings?.volume))
      ? Math.min(100, Math.max(0, Math.round(Number(rawSettings.volume))))
      : 70,
    muted: Boolean(rawSettings?.muted),
    ...(savedAudioDevice && savedAudioDevice !== 'null' ? { audioDevice: savedAudioDevice } : {}),
  };

  function persistPlaylists() {
    writeJsonAtomic(playlistsFile, { version: 1, playlists });
  }

  function persistSettings() {
    writeJsonAtomic(settingsFile, { version: 1, ...settings });
  }

  function normalizeName(name) {
    const n = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!n) {
      const err = new Error('Nama playlist wajib diisi.');
      err.status = 400;
      throw err;
    }
    return n;
  }

  function sanitizeSource(source) {
    if (!source || typeof source !== 'object') return null;
    if (source.type !== 'youtube' && source.type !== 'spotify') return null;
    const url = String(source.url || '').slice(0, 500);
    if (!url) return null;
    return {
      type: source.type,
      url,
      id: String(source.id || '').slice(0, 160),
      name: String(source.name || '').slice(0, 160),
      ...(source.coverUrl ? { coverUrl: String(source.coverUrl).slice(0, 500) } : {}),
    };
  }

  function prepareImportedTracks(tracks) {
    if (!Array.isArray(tracks)) return [];
    const out = [];
    for (const raw of tracks) {
      const t = sanitizeTrack(raw);
      if (!t) continue;
      out.push({ ...t, entryId: newEntryId() });
      if (out.length >= MAX_PLAYLIST_TRACKS) break;
    }
    return out;
  }

  function findIndex(id) {
    return playlists.findIndex((p) => p.id === id);
  }

  function listPlaylists() {
    return clone(playlists);
  }

  function getPlaylist(id) {
    const p = playlists.find((x) => x.id === id);
    return p ? clone(p) : null;
  }

  function createPlaylist({ name, description = '', tracks = [], source = null, coverUrl = '' } = {}) {
    if (playlists.length >= 300) {
      const err = new Error('Batas jumlah playlist tercapai (300).');
      err.status = 400;
      throw err;
    }
    const now = new Date().toISOString();
    const playlist = {
      id: newPlaylistId(),
      name: normalizeName(name),
      description: String(description || '').slice(0, 300),
      pinned: false,
      source: sanitizeSource(source),
      coverUrl: String(coverUrl || '').slice(0, 500),
      tracks: prepareImportedTracks(tracks),
      createdAt: now,
      updatedAt: now,
    };
    playlists.push(playlist);
    persistPlaylists();
    return clone(playlist);
  }

  function updatePlaylist(id, patch = {}) {
    const idx = findIndex(id);
    if (idx < 0) return null;
    const p = playlists[idx];
    if (patch.name !== undefined) p.name = normalizeName(patch.name);
    if (patch.description !== undefined) p.description = String(patch.description || '').slice(0, 300);
    if (patch.pinned !== undefined) p.pinned = Boolean(patch.pinned);
    if (patch.coverUrl !== undefined) p.coverUrl = String(patch.coverUrl || '').slice(0, 500);
    p.updatedAt = new Date().toISOString();
    persistPlaylists();
    return clone(p);
  }

  function deletePlaylist(id) {
    const idx = findIndex(id);
    if (idx < 0) return false;
    playlists.splice(idx, 1);
    persistPlaylists();
    return true;
  }

  function addTrack(id, rawTrack) {
    const p = playlists.find((x) => x.id === id);
    if (!p) return null;
    const track = sanitizeTrack(rawTrack);
    if (!track) {
      const err = new Error('Data lagu tidak valid.');
      err.status = 400;
      throw err;
    }
    if (p.tracks.length >= MAX_PLAYLIST_TRACKS) {
      const err = new Error(`Playlist penuh (maksimal ${MAX_PLAYLIST_TRACKS} lagu).`);
      err.status = 400;
      throw err;
    }
    p.tracks.push({ ...track, entryId: newEntryId() });
    p.updatedAt = new Date().toISOString();
    persistPlaylists();
    return clone(p);
  }

  function removeTrack(id, entryId) {
    const p = playlists.find((x) => x.id === id);
    if (!p) return null;
    const before = p.tracks.length;
    p.tracks = p.tracks.filter((t) => t.entryId !== entryId);
    if (p.tracks.length !== before) {
      p.updatedAt = new Date().toISOString();
      persistPlaylists();
    }
    return clone(p);
  }

  function replaceImport(id, { name, tracks, source, coverUrl } = {}) {
    const p = playlists.find((x) => x.id === id);
    if (!p) return null;
    if (name) p.name = normalizeName(name);
    if (source) p.source = sanitizeSource(source);
    if (coverUrl !== undefined) p.coverUrl = String(coverUrl || '').slice(0, 500);
    p.tracks = prepareImportedTracks(tracks);
    p.updatedAt = new Date().toISOString();
    persistPlaylists();
    return clone(p);
  }

  function getSettings() {
    return { ...settings };
  }

  function updateSettings(patch = {}) {
    if (patch.volume !== undefined) {
      const v = Number(patch.volume);
      if (Number.isFinite(v)) settings.volume = Math.min(100, Math.max(0, Math.round(v)));
    }
    if (patch.muted !== undefined) settings.muted = Boolean(patch.muted);
    if (patch.audioDevice !== undefined) {
      const selected = String(patch.audioDevice ?? '').trim().slice(0, 200);
      if (selected && selected !== 'null') settings.audioDevice = selected;
      else delete settings.audioDevice;
    }
    persistSettings();
    return { ...settings };
  }

  return {
    dataDir,
    listPlaylists,
    getPlaylist,
    createPlaylist,
    updatePlaylist,
    deletePlaylist,
    addTrack,
    removeTrack,
    replaceImport,
    getSettings,
    updateSettings,
  };
}
