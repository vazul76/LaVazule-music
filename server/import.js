import { importSpotifyPlaylist, isSpotifyPlaylistId } from './spotify-public.js';

export class ImportUrlError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
    this.code = 'INVALID_IMPORT_URL';
  }
}

const SPOTIFY_HOSTS = new Set(['open.spotify.com', 'play.spotify.com', 'spotify.com', 'www.spotify.com']);
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
]);

/** Validasi & normalisasi URL playlist publik Spotify / YouTube. */
export function parseImportUrl(input) {
  let raw = String(input || '').trim();
  if (!raw) throw new ImportUrlError('URL playlist wajib diisi.');
  if (raw.length > 600) throw new ImportUrlError('URL terlalu panjang.');

  const spotifyUri = raw.match(/^spotify:playlist:([A-Za-z0-9]{10,40})$/i);
  if (spotifyUri) {
    const id = spotifyUri[1];
    return {
      type: 'spotify',
      id,
      url: `https://open.spotify.com/playlist/${id}`,
      playlistUrl: `https://open.spotify.com/playlist/${id}`,
    };
  }

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    if (/^(?:[\w-]+\.)*(?:spotify\.com|youtube\.com)\//i.test(raw)) {
      raw = `https://${raw}`;
    } else {
      throw new ImportUrlError('Masukkan URL playlist YouTube atau Spotify yang valid.');
    }
  }

  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new ImportUrlError('URL tidak valid.');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new ImportUrlError('Hanya URL http/https yang didukung.');
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');

  if (SPOTIFY_HOSTS.has(u.hostname.toLowerCase()) || host === 'open.spotify.com') {
    let path = u.pathname.replace(/^\/+|\/+$/g, '');
    path = path.replace(/^intl-[a-z]{2,3}(?:-[a-z]{2})?\//i, '');
    const m = path.match(/^(?:embed\/)?playlist\/([A-Za-z0-9]{10,40})$/i);
    if (!m || !isSpotifyPlaylistId(m[1])) {
      throw new ImportUrlError(
        'URL Spotify harus berupa playlist publik, contoh: https://open.spotify.com/playlist/ID',
      );
    }
    const id = m[1];
    return {
      type: 'spotify',
      id,
      url: `https://open.spotify.com/playlist/${id}`,
      playlistUrl: `https://open.spotify.com/playlist/${id}`,
    };
  }

  if (YOUTUBE_HOSTS.has(host)) {
    const list = u.searchParams.get('list') || '';
    const p = u.pathname.replace(/\/+$/g, '') || '/';
    if (!list || (p !== '/playlist' && p !== '/watch')) {
      throw new ImportUrlError(
        'URL YouTube harus berupa playlist publik, contoh: https://www.youtube.com/playlist?list=ID',
      );
    }
    if (list === 'WL' || list === 'LL') {
      throw new ImportUrlError(
        'Watch Later / Liked Videos YouTube bersifat privat dan tidak dapat diimpor tanpa login.',
      );
    }
    if (list.startsWith('RD')) {
      throw new ImportUrlError(
        'Mix/radio otomatis YouTube (ID diawali RD) tidak didukung. Gunakan URL playlist biasa.',
      );
    }
    if (!/^[A-Za-z0-9_-]{10,140}$/.test(list)) {
      throw new ImportUrlError('ID playlist YouTube tidak valid.');
    }
    return {
      type: 'youtube',
      id: list,
      url: `https://www.youtube.com/playlist?list=${list}`,
      playlistUrl: `https://www.youtube.com/playlist?list=${list}`,
    };
  }

  throw new ImportUrlError(
    'Hanya playlist publik dari YouTube (youtube.com/playlist?list=...) atau Spotify (open.spotify.com/playlist/...) yang didukung.',
  );
}

function combineWarning(result) {
  if (result.warning) return result.warning;
  if (result.truncated) return 'Playlist terlalu panjang; hanya sebagian lagu yang diimpor.';
  return null;
}

export function createImporter({ ytdlp, spotifyLogger = console }) {
  async function importFromUrl(rawUrl) {
    const parsed = parseImportUrl(rawUrl);
    if (parsed.type === 'spotify') {
      let result;
      try {
        result = await importSpotifyPlaylist(parsed.id, { logger: spotifyLogger });
      } catch (err) {
        const e = new Error(err.message || 'Gagal mengimpor playlist Spotify');
        e.status = 502;
        e.code = 'SPOTIFY_IMPORT_FAILED';
        throw e;
      }
      const name = result.name || 'Playlist Spotify';
      return {
        type: 'spotify',
        name,
        coverUrl: result.coverUrl || '',
        tracks: result.tracks,
        truncated: Boolean(result.truncated),
        warning: combineWarning(result),
        source: {
          type: 'spotify',
          id: parsed.id,
          url: parsed.url,
          name,
          ...(result.coverUrl ? { coverUrl: result.coverUrl } : {}),
        },
      };
    }

    // YouTube
    let result;
    try {
      result = await ytdlp.importYoutubePlaylist(parsed.url);
    } catch (err) {
      const e = new Error(
        `Gagal mengimpor playlist YouTube: ${err.message || 'tidak diketahui'}. Pastikan playlist publik.`,
      );
      e.status = 502;
      e.code = 'YOUTUBE_IMPORT_FAILED';
      throw e;
    }
    if (!result.tracks.length) {
      const e = new Error('Playlist YouTube kosong atau tidak dapat diakses. Pastikan playlist publik.');
      e.status = 502;
      e.code = 'YOUTUBE_IMPORT_EMPTY';
      throw e;
    }
    const name = 'Playlist YouTube';
    return {
      type: 'youtube',
      name,
      coverUrl: result.tracks[0]?.coverUrl || '',
      tracks: result.tracks,
      truncated: Boolean(result.truncated),
      warning: combineWarning(result),
      source: { type: 'youtube', id: parsed.id, url: parsed.url, name },
    };
  }

  return { importFromUrl };
}
