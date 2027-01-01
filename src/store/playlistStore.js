import { create } from 'zustand';
import { api } from '../lib/api.js';

export const usePlaylistStore = create((set, get) => ({
  playlists: [],
  loading: false,
  loaded: false,
  error: null,

  fetchPlaylists: async ({ force = false } = {}) => {
    if (get().loading) return;
    if (get().loaded && !force) return;
    set({ loading: true, error: null });
    try {
      const data = await api.getPlaylists();
      set({ playlists: Array.isArray(data?.playlists) ? data.playlists : [], loaded: true });
    } catch (err) {
      set({ error: err.message || 'Gagal memuat playlist.' });
    } finally {
      set({ loading: false });
    }
  },

  createPlaylist: async (name) => {
    const data = await api.createPlaylist(name);
    set((s) => ({ playlists: [...s.playlists, data.playlist] }));
    return data.playlist;
  },

  updatePlaylist: async (id, patch) => {
    const data = await api.updatePlaylist(id, patch);
    set((s) => ({
      playlists: s.playlists.map((p) => (p.id === id ? data.playlist : p)),
    }));
    return data.playlist;
  },

  deletePlaylist: async (id) => {
    await api.deletePlaylist(id);
    set((s) => ({ playlists: s.playlists.filter((p) => p.id !== id) }));
  },

  addTrack: async (id, track) => {
    const data = await api.addTrackToPlaylist(id, track);
    set((s) => ({
      playlists: s.playlists.map((p) => (p.id === id ? data.playlist : p)),
    }));
    return data.playlist;
  },

  removeTrack: async (id, entryId) => {
    const data = await api.removeTrackFromPlaylist(id, entryId);
    set((s) => ({
      playlists: s.playlists.map((p) => (p.id === id ? data.playlist : p)),
    }));
    return data.playlist;
  },

  importPlaylist: async (url, name) => {
    const data = await api.importPlaylist(url, name);
    set((s) => ({ playlists: [...s.playlists, data.playlist] }));
    return data;
  },

  refreshPlaylist: async (id) => {
    const data = await api.refreshPlaylist(id);
    set((s) => ({
      playlists: s.playlists.map((p) => (p.id === id ? data.playlist : p)),
    }));
    return data;
  },

  resetPlaylists: () => set({ playlists: [], loading: false, loaded: false, error: null }),
}));
