import { create } from 'zustand';

export const useUiStore = create((set) => ({
  addTrackTarget: null,
  openAddToPlaylist: (track) => set({ addTrackTarget: track }),
  closeAddToPlaylist: () => set({ addTrackTarget: null }),
}));
