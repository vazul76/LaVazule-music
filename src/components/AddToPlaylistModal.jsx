import { useEffect, useState } from 'react';
import { Plus, Loader2, ListMusic, AlertCircle } from 'lucide-react';
import Modal from './Modal.jsx';
import CoverImage from './CoverImage.jsx';
import PlaylistCover from './PlaylistCover.jsx';
import { useUiStore } from '../store/uiStore.js';
import { usePlaylistStore } from '../store/playlistStore.js';
import { useAppStore } from '../store/appStore.js';
import { trackThumb } from '../lib/format.js';

export default function AddToPlaylistModal() {
  const target = useUiStore((s) => s.addTrackTarget);
  const close = useUiStore((s) => s.closeAddToPlaylist);
  const pushToast = useAppStore((s) => s.pushToast);

  const playlists = usePlaylistStore((s) => s.playlists);
  const loaded = usePlaylistStore((s) => s.loaded);
  const loading = usePlaylistStore((s) => s.loading);
  const loadError = usePlaylistStore((s) => s.error);
  const fetchPlaylists = usePlaylistStore((s) => s.fetchPlaylists);
  const createPlaylist = usePlaylistStore((s) => s.createPlaylist);
  const addTrack = usePlaylistStore((s) => s.addTrack);

  const [busyId, setBusyId] = useState('');
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const open = Boolean(target);

  useEffect(() => {
    if (open) {
      setError('');
      setNewName('');
      fetchPlaylists();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const busy = creating || Boolean(busyId);

  const handleAdd = async (playlist) => {
    if (busy || !target) return;
    setBusyId(playlist.id);
    setError('');
    try {
      await addTrack(playlist.id, target);
      pushToast(`"${target.title}" ditambahkan ke "${playlist.name}".`, 'success');
      close();
    } catch (err) {
      setError(err.message || 'Gagal menambahkan lagu.');
      setBusyId('');
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (busy || !target) return;
    const name = newName.trim();
    if (!name) {
      setError('Nama playlist baru wajib diisi.');
      return;
    }
    setCreating(true);
    setError('');
    try {
      const playlist = await createPlaylist(name);
      await addTrack(playlist.id, target);
      pushToast(`Playlist "${playlist.name}" dibuat dan lagu ditambahkan.`, 'success');
      setNewName('');
      close();
    } catch (err) {
      setError(err.message || 'Gagal membuat playlist.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Tambahkan ke playlist"
      closeDisabled={busy}
      maxWidth="max-w-md"
    >
      {target && (
        <div className="flex items-center gap-3 p-2.5 rounded-xl bg-app-card border border-app-border/70 mb-4">
          <CoverImage
            src={trackThumb(target)}
            alt=""
            className="w-11 h-11 rounded-lg shrink-0 bg-app-hover"
            iconClassName="w-4 h-4"
          />
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-white truncate">{target.title}</div>
            <div className="text-xs text-app-subtle truncate mt-0.5">{target.artist}</div>
          </div>
        </div>
      )}

      {error && (
        <div className="mb-3 flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2.5 text-xs text-red-100">
          <AlertCircle size={15} className="text-red-400 shrink-0 mt-0.5" />
          <span className="break-words">{error}</span>
        </div>
      )}

      <div className="text-[11px] uppercase tracking-wider text-app-subtle mb-1.5 px-1">
        Playlist tersimpan
      </div>

      {loadError && !playlists.length ? (
        <div className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs text-red-100">
          <p>{loadError}</p>
          <button
            type="button"
            onClick={() => fetchPlaylists({ force: true })}
            className="mt-2 text-app-accent hover:underline"
          >
            Coba lagi
          </button>
        </div>
      ) : loading && !loaded ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 animate-pulse">
              <div className="w-10 h-10 rounded-lg bg-app-card" />
              <div className="flex-1 h-3 rounded bg-app-card" />
            </div>
          ))}
        </div>
      ) : playlists.length === 0 ? (
        <div className="flex items-center gap-3 rounded-xl border border-dashed border-app-border px-3 py-4 text-xs text-app-subtle">
          <ListMusic size={18} className="text-app-accent/60 shrink-0" />
          <span>Belum ada playlist. Buat playlist baru untuk menyimpan lagu ini.</span>
        </div>
      ) : (
        <div className="space-y-1 max-h-64 overflow-y-auto -mx-1 px-1">
          {playlists.map((playlist) => {
            const isBusy = busyId === playlist.id;
            return (
              <button
                key={playlist.id}
                type="button"
                disabled={busy}
                onClick={() => handleAdd(playlist)}
                className="w-full flex items-center gap-3 p-2 rounded-xl text-left hover:bg-app-hover/70 transition disabled:opacity-55"
              >
                <PlaylistCover playlist={playlist} className="w-10 h-10 rounded-lg shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-white truncate">
                    {playlist.name}
                  </span>
                  <span className="block text-[11px] text-app-subtle">
                    {playlist.tracks.length} lagu
                  </span>
                </span>
                {isBusy ? (
                  <Loader2 size={17} className="animate-spin text-app-accent shrink-0" />
                ) : (
                  <Plus size={17} className="text-app-subtle shrink-0" />
                )}
              </button>
            );
          })}
        </div>
      )}

      <form onSubmit={handleCreate} className="mt-4 pt-4 border-t border-app-border/70">
        <label className="block text-[11px] uppercase tracking-wider text-app-subtle mb-1.5 px-1">
          Atau buat playlist baru
        </label>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            maxLength={80}
            disabled={busy}
            placeholder="Nama playlist baru"
            className="flex-1 min-w-0 rounded-xl border border-app-border bg-app-surface px-3 py-2.5 text-sm text-white placeholder:text-app-muted outline-none focus:border-app-accent/60 focus:ring-1 focus:ring-app-accent/30 disabled:opacity-55"
          />
          <button
            type="submit"
            disabled={busy || !newName.trim()}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-app-accent text-[#1a1026] px-3.5 py-2.5 text-sm font-semibold hover:bg-[#dcc2ff] transition disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {creating ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
            Buat &amp; tambah
          </button>
        </div>
      </form>
    </Modal>
  );
}
