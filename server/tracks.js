import crypto from 'node:crypto';

export const MAX_PLAYLIST_TRACKS = 1000;

const YT_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;
const SP_ID_RE = /^[A-Za-z0-9]{10,40}$/;

function str(v, max = 300) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
}

function httpUrl(v, max = 600) {
  const s = str(v, max);
  if (!s) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? s : '';
  } catch {
    return '';
  }
}

/** Bersihkan & batasi field track dari client / importer / yt-dlp. */
export function sanitizeTrack(input, { keepEntryId = false } = {}) {
  if (!input || typeof input !== 'object') return null;
  let videoId = str(input.videoId, 32);
  if (videoId && !YT_ID_RE.test(videoId)) videoId = '';

  let spotifyId = str(input.spotifyId, 48);
  if (spotifyId.includes(':')) spotifyId = spotifyId.split(':').pop();
  if (spotifyId && !SP_ID_RE.test(spotifyId)) spotifyId = '';

  let source = input.source === 'spotify' ? 'spotify' : 'youtube';
  if (!videoId && !spotifyId) {
    // Coba turunkan dari id
    const rawId = str(input.id, 80);
    if (rawId.startsWith('yt_') && YT_ID_RE.test(rawId.slice(3))) {
      source = 'youtube';
      videoId = rawId.slice(3);
    } else if (rawId.startsWith('sp_') && SP_ID_RE.test(rawId.slice(3))) {
      source = 'spotify';
      spotifyId = rawId.slice(3);
    } else {
      return null;
    }
  }
  if (source === 'spotify' && !spotifyId) {
    return null;
  }
  if (source === 'youtube' && !videoId) {
    return null;
  }

  const title = str(input.title, 220);
  if (!title) return null;

  const artist = str(input.artist, 160) || 'Unknown';
  const album = str(input.album, 160);
  let durationSeconds = Number(input.durationSeconds);
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) durationSeconds = 0;
  durationSeconds = Math.min(durationSeconds, 24 * 3600);

  const thumbUrl =
    httpUrl(input.thumbUrl) || (videoId ? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` : '');
  const coverUrl =
    httpUrl(input.coverUrl) || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '');

  const id = source === 'spotify' ? `sp_${spotifyId}` : `yt_${videoId}`;
  const track = {
    id,
    source,
    ...(videoId ? { videoId } : {}),
    ...(spotifyId ? { spotifyId } : {}),
    title,
    artist,
    ...(album ? { album } : {}),
    durationSeconds: Math.round(durationSeconds),
    thumbUrl,
    coverUrl,
  };
  if (keepEntryId) {
    const entryId = str(input.entryId, 64);
    if (entryId) track.entryId = entryId;
  }
  return track;
}

export function newEntryId() {
  return `e_${crypto.randomBytes(6).toString('hex')}`;
}

export function newPlaylistId() {
  return `pl_${crypto.randomBytes(6).toString('hex')}`;
}

export function newQueueUid() {
  return `q_${crypto.randomBytes(8).toString('hex')}`;
}
