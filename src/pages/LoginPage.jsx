import { useState } from 'react';
import { Loader2, AlertCircle, LogIn } from 'lucide-react';
import { api } from '../lib/api.js';
import { LogoMark } from '../components/Logo.jsx';

export default function LoginPage({ onSuccess }) {
  const [passcode, setPasscode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!passcode.trim()) {
      setError('Passcode wajib diisi.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.login(passcode);
      setPasscode('');
      onSuccess?.();
    } catch (err) {
      setError(err.message || 'Login gagal.');
      setBusy(false);
    }
  };

  return (
    <div className="relative min-h-[100dvh] w-full flex items-center justify-center p-4 overflow-hidden">
      <div
        className="pointer-events-none absolute -top-28 -left-24 w-[420px] h-[420px] rounded-full bg-[#7c5cc4]/20 blur-3xl"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -bottom-32 -right-24 w-[440px] h-[440px] rounded-full bg-[#cba6f7]/10 blur-3xl"
        aria-hidden="true"
      />

      <div className="relative w-full max-w-sm rounded-3xl border border-app-border bg-[#121218]/90 backdrop-blur-xl p-6 sm:p-7 shadow-2xl shadow-black/60 animate-pop-in">
        <div className="flex flex-col items-center text-center">
          <LogoMark className="w-14 h-14 mb-4 drop-shadow-[0_8px_24px_rgba(124,92,196,0.4)]" />
          <div className="text-sm font-semibold tracking-tight text-white">
            LaVazule<span className="text-app-accent"> Music</span>
          </div>
          <h1 className="text-xl font-bold text-white mt-3">Masuk</h1>
          <p className="text-sm text-app-subtle mt-1.5">
            Masukkan passcode untuk mengakses pemutar.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-3.5">
          <div>
            <label htmlFor="passcode" className="block text-xs font-medium text-app-text mb-1.5">
              Passcode
            </label>
            <input
              id="passcode"
              type="password"
              autoFocus
              autoComplete="current-password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              disabled={busy}
              placeholder="••••••••"
              className="w-full rounded-xl border border-app-border bg-app-surface px-3.5 py-3 text-center text-base tracking-[0.28em] text-white placeholder:text-app-muted outline-none focus:border-app-accent/60 focus:ring-1 focus:ring-app-accent/30 disabled:opacity-55"
            />
          </div>

          {error && (
            <div
              className="flex items-start gap-2.5 rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2.5 text-xs text-red-100"
              role="alert"
            >
              <AlertCircle size={15} className="text-red-400 shrink-0 mt-0.5" />
              <span className="break-words leading-relaxed">{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={busy || !passcode.trim()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-app-accent text-[#1a1026] py-3 text-sm font-semibold hover:bg-[#dcc2ff] active:scale-[0.99] transition disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {busy ? <Loader2 size={17} className="animate-spin" /> : <LogIn size={17} />}
            {busy ? 'Memeriksa...' : 'Masuk'}
          </button>
        </form>

        <p className="mt-5 text-center text-[11px] text-app-muted leading-relaxed">
          Passcode diatur melalui <span className="text-app-subtle">APP_PASSCODE</span> di server.
        </p>
      </div>
    </div>
  );
}
