import { useEffect, useState } from 'react';
import { Download, Loader2, AlertCircle, Info } from 'lucide-react';
import Modal from './Modal.jsx';
import { usePlaylistStore } from '../store/playlistStore.js';
import { useAppStore } from '../store/appStore.js';

export default function ImportPlaylistModal({ open, onClose, onImported }) {
  const importPlaylist = usePlaylistStore((s) => s.importPlaylist);
  const pushToast = useAppStore((s) => s.pushToast);

  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setUrl('');
      setName('');
      setError('');
      setBusy(false);
    }
  }, [open]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const trimmed = url.trim();
    if (!trimmed) {
      setError('URL playlist wajib diisi.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await importPlaylist(trimmed, name.trim());
      const typeLabel = res.imported?.type === 'spotify' ? 'Spotify' : 'YouTube';
      pushToast(
        `Berhasil mengimpor ${res.playlist.tracks.length} lagu dari ${typeLabel}.`,
        'success',
      );
      if (res.warning) pushToast(res.warning, 'warning', 9000);
      onClose?.();
      onImported?.(res.playlist);
    } catch (err) {
      setError(err.message || 'Gagal mengimpor playlist.');
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Impor playlist publik"
      closeDisabled={busy}
      maxWidth="max-w-lg"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-xl border border-app-border px-4 py-2 text-sm text-app-text hover:text-white hover:bg-app-hover transition disabled:opacity-45"
          >
            Batal
          </button>
          <button
            type="submit"
            form="import-playlist-form"
            disabled={busy || !url.trim()}
            className="inline-flex items-center gap-2 rounded-xl bg-app-accent text-[#1a1026] px-4 py-2 text-sm font-semibold hover:bg-[#dcc2ff] transition disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
            {busy ? 'Mengimpor...' : 'Impor playlist'}
          </button>
        </>
      }
    >
      <form id="import-playlist-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-xl border border-app-accent/25 bg-app-accent/[0.07] px-3.5 py-3 text-xs text-app-text leading-relaxed">
          <Info size={16} className="text-app-accent shrink-0 mt-0.5" />
          <p>
            Tempel tautan playlist <span className="text-white font-medium">publik</span> YouTube
            atau Spotify. Tidak perlu login atau Premium. Audio diputar dari YouTube; lagu Spotify
            dicocokkan otomatis ke YouTube.
          </p>
        </div>

        <div>
          <label htmlFor="import-url" className="block text-xs font-medium text-app-text mb-1.5">
            URL playlist
          </label>
          <input
            id="import-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            disabled={busy}
            placeholder="https://open.spotify.com/playlist/... atau https://www.youtube.com/playlist?list=..."
            className="w-full rounded-xl border border-app-border bg-app-surface px-3.5 py-2.5 text-sm text-white placeholder:text-app-muted outline-none focus:border-app-accent/60 focus:ring-1 focus:ring-app-accent/30 disabled:opacity-55"
          />
          <p className="mt-1.5 text-[11px] text-app-subtle leading-relaxed">
            Contoh: <span className="text-app-text">open.spotify.com/playlist/ID</span> ·{" "}
            <span className="text-app-text">youtube.com/playlist?list=ID</span>. Batas impor: 1000
            lagu (Spotify) / 500 lagu (YouTube).
          </p>
        </div>

        <div>
          <label htmlFor="import-name" className="block text-xs font-medium text-app-text mb-1.5">
            Nama playlist <span className="text-app-subtle font-normal">(opsional)</span>
          </label>
          <input
            id="import-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
            maxLength={80}
            placeholder="Kosongkan untuk memakai nama dari sumber"
            className="w-full rounded-xl border border-app-border bg-app-surface px-3.5 py-2.5 text-sm text-white placeholder:text-app-muted outline-none focus:border-app-accent/60 focus:ring-1 focus:ring-app-accent/30 disabled:opacity-55"
          />
        </div>

        {busy && (
          <div className="flex items-center gap-2.5 rounded-xl border border-app-border bg-app-card px-3.5 py-3 text-xs text-app-text">
            <Loader2 size={16} className="animate-spin text-app-accent shrink-0" />
            <span>
              Mengambil daftar lagu... Proses dapat memerlukan waktu sesuai ukuran playlist.
            </span>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2.5 rounded-xl border border-red-400/30 bg-red-400/10 px-3.5 py-3 text-xs text-red-100">
            <AlertCircle size={16} className="text-red-400 shrink-0 mt-0.5" />
            <span className="break-words leading-relaxed">{error}</span>
          </div>
        )}
      </form>
    </Modal>
  );
}
