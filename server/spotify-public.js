/**
 * Import playlist Spotify PUBLIK tanpa login / cookie / API key.
 *
 * Cara kerja:
 * 1. Buka halaman embed publik (open.spotify.com/embed/playlist/<id>).
 *    Halaman embed menyertakan token akses anonim (tanpa akun) dan data 50 lagu pertama.
 * 2. Gunakan token anonim tsb untuk query persisted GraphQL `fetchPlaylist`
 *    (operation hash dapat berubah sewaktu-waktu) dengan paginasi offset/limit.
 * 3. Jika query lengkap gagal (mis. hash berubah), fallback ke lagu yang tersedia
 *    di halaman embed (umumnya maksimal 100) dengan peringatan eksplisit.
 *
 * Tidak ada kredensial Spotify yang disimpan. Metadata hanya dipakai untuk
 * dicocokkan ke audio YouTube lewat yt-dlp saat lagu diputar.
 */

export const SPOTIFY_FETCH_PLAYLIST_HASH =
  'a65e12194ed5fc443a1cdebed5fabe33ca5b07b987185d63c72483867ad13cb4';
export const SPOTIFY_PATHFINDER_URL = 'https://api-partner.spotify.com/pathfinder/v1/query';
export const SPOTIFY_EMBED_FALLBACK_LIMIT = 100;
export const SPOTIFY_IMPORT_CAP = 1000;
const PAGE_LIMIT = 100;

const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

export function isSpotifyPlaylistId(id) {
  return /^[A-Za-z0-9]{10,40}$/.test(String(id || ''));
}

export function cleanSpotifyText(value, max = 220) {
  return String(value || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function chooseImage(sources = [], preferredWidth = 300) {
  const list = (Array.isArray(sources) ? sources : []).filter(
    (s) => s && typeof s.url === 'string' && /^https?:\/\//.test(s.url),
  );
  if (!list.length) return { url: '', thumbUrl: '' };
  const sorted = list.slice().sort((a, b) => {
    const aw = Number(a.width) || 0;
    const bw = Number(b.width) || 0;
    return aw - bw;
  });
  const cover = sorted.find((s) => (Number(s.width) || 0) >= preferredWidth) || sorted[sorted.length - 1];
  const thumb =
    sorted.find((s) => (Number(s.width) || 0) >= 64) || sorted[0];
  return { url: cover.url, thumbUrl: thumb.url };
}

/** Ambil token anonim + data embed dari HTML halaman embed Spotify. */
export function extractEmbedData(html) {
  const m = String(html || '').match(
    /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/,
  );
  if (!m) throw new Error('Data halaman embed Spotify tidak ditemukan');
  let data;
  try {
    data = JSON.parse(m[1]);
  } catch {
    throw new Error('Data halaman embed Spotify tidak dapat dibaca');
  }
  const pageProps = data?.props?.pageProps || {};
  const state = pageProps.state || {};
  const entity = state?.data?.entity || {};
  const settings = state?.settings || {};
  const session = settings.session || {};
  const accessToken = typeof session.accessToken === 'string' ? session.accessToken : '';
  const expiresAt = Number(session.accessTokenExpirationTimestampMs) || 0;
  const cover = chooseImage(entity.coverArt?.sources || [], 300);

  return {
    name: cleanSpotifyText(entity.name || entity.title || 'Playlist Spotify', 160),
    coverUrl: cover.url,
    accessToken,
    expiresAt,
    clientId: settings.clientId || '',
    embedTracks: Array.isArray(entity.trackList) ? entity.trackList : [],
    isAnonymous: session.isAnonymous !== false,
  };
}

/** Ubah satu item trackList embed menjadi track lokal (belum di-sanitize). */
export function mapEmbedTrack(entry, { coverUrl = '' } = {}) {
  if (!entry || typeof entry !== 'object') return null;
  const uri = String(entry.uri || '');
  const m = uri.match(/^spotify:track:([A-Za-z0-9]+)$/);
  if (!m) return null;
  if (entry.entityType && entry.entityType !== 'track') return null;
  const title = cleanSpotifyText(entry.title, 220);
  if (!title) return null;
  const artist = cleanSpotifyText(entry.subtitle, 160) || 'Unknown';
  return {
    id: `sp_${m[1]}`,
    source: 'spotify',
    spotifyId: m[1],
    title,
    artist,
    durationSeconds: Math.round((Number(entry.duration) || 0) / 1000),
    coverUrl,
    thumbUrl: coverUrl,
  };
}

/** Ubah satu item GraphQL playlistV2.content.items menjadi track lokal. */
export function mapPathfinderItem(item) {
  const data = item?.itemV2?.data;
  if (!data || data.__typename !== 'Track') return null;
  const uri = String(data.uri || '');
  const m = uri.match(/^spotify:track:([A-Za-z0-9]+)$/);
  if (!m) return null;
  const title = cleanSpotifyText(data.name, 220);
  if (!title) return null;
  const artists = (data.artists?.items || [])
    .map((a) => cleanSpotifyText(a?.profile?.name, 120))
    .filter(Boolean);
  const albumArtists = (data.albumOfTrack?.artists?.items || [])
    .map((a) => cleanSpotifyText(a?.profile?.name || a?.name, 120))
    .filter(Boolean);
  const artist = (artists.length ? artists : albumArtists).join(', ') || 'Unknown';
  const album = cleanSpotifyText(data.albumOfTrack?.name, 160);
  const image = chooseImage(data.albumOfTrack?.coverArt?.sources || [], 300);
  const durationMs = Number(data.trackDuration?.totalMilliseconds) || 0;
  return {
    id: `sp_${m[1]}`,
    source: 'spotify',
    spotifyId: m[1],
    title,
    artist,
    ...(album ? { album } : {}),
    durationSeconds: Math.round(durationMs / 1000),
    coverUrl: image.url,
    thumbUrl: image.thumbUrl || image.url,
  };
}

async function fetchWithTimeout(fetchImpl, url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Permintaan ke Spotify timeout')), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchEmbedPage(playlistId, fetchImpl) {
  const url = `https://open.spotify.com/embed/playlist/${encodeURIComponent(playlistId)}`;
  const res = await fetchWithTimeout(
    fetchImpl,
    url,
    {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en',
      },
      redirect: 'follow',
    },
    20000,
  );
  if (!res.ok) {
    if (res.status === 404) throw new Error('Playlist Spotify tidak ditemukan atau tidak publik.');
    throw new Error(`Halaman embed Spotify membalas HTTP ${res.status}`);
  }
  const html = await res.text();
  return extractEmbedData(html);
}

async function fetchPathfinderPage({ playlistId, token, offset, limit, hash, fetchImpl }) {
  const variables = {
    uri: `spotify:playlist:${playlistId}`,
    offset,
    limit,
    enableWatchFeedEntrypoint: false,
  };
  const params = new URLSearchParams({
    operationName: 'fetchPlaylist',
    variables: JSON.stringify(variables),
    extensions: JSON.stringify({ persistedQuery: { version: 1, sha256Hash: hash } }),
  });
  const res = await fetchWithTimeout(
    fetchImpl,
    `${SPOTIFY_PATHFINDER_URL}?${params.toString()}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Accept-Language': 'en',
        'app-platform': 'WebPlayer',
        'User-Agent': BROWSER_UA,
        Referer: 'https://open.spotify.com/',
      },
      redirect: 'follow',
    },
    25000,
  );
  let body = null;
  try {
    body = await res.json();
  } catch {
    // biarkan null
  }
  if (!res.ok) {
    const gqlMsg = body?.errors?.[0]?.message ? ` (${body.errors[0].message})` : '';
    const err = new Error(`Spotify pathfinder HTTP ${res.status}${gqlMsg}`);
    err.status = res.status;
    throw err;
  }
  if (body?.errors?.length && !body?.data?.playlistV2) {
    throw new Error(`Spotify GraphQL error: ${body.errors[0]?.message || 'unknown'}`);
  }
  const playlist = body?.data?.playlistV2;
  if (!playlist || !playlist.content) throw new Error('Struktur playlist Spotify tidak dikenali');
  return playlist;
}

/**
 * Import playlist Spotify publik.
 * @returns {Promise<{id:string,name:string,coverUrl:string,tracks:object[],warning:string|null,truncated:boolean,method:'pathfinder'|'embed'}>}
 */
export async function importSpotifyPlaylist(
  playlistId,
  { fetchImpl = globalThis.fetch, logger = console, hash = SPOTIFY_FETCH_PLAYLIST_HASH, cap = SPOTIFY_IMPORT_CAP } = {},
) {
  const id = String(playlistId || '').trim();
  if (!isSpotifyPlaylistId(id)) throw new Error('ID playlist Spotify tidak valid');

  let embed;
  try {
    embed = await fetchEmbedPage(id, fetchImpl);
  } catch (err) {
    logger.warn?.(`[spotify] gagal membuka halaman embed: ${err.message}`);
    throw new Error(
      `Gagal mengambil playlist Spotify publik. Pastikan playlist publik dan ID benar. (${err.message})`,
    );
  }

  const embedTracks = embed.embedTracks
    .map((entry) => mapEmbedTrack(entry, { coverUrl: embed.coverUrl }))
    .filter(Boolean);

  const canTryPathfinder =
    Boolean(embed.accessToken) && (!embed.expiresAt || embed.expiresAt > Date.now() + 5000);

  if (canTryPathfinder) {
    try {
      const tracks = [];
      let name = embed.name;
      let coverUrl = embed.coverUrl;
      let totalCount = null;
      let offset = 0;
      let truncated = false;
      let pages = 0;

      while (offset < cap) {
        if (pages >= 40) break;
        pages += 1;
        const limit = Math.min(PAGE_LIMIT, cap - offset);
        const playlist = await fetchPathfinderPage({
          playlistId: id,
          token: embed.accessToken,
          offset,
          limit,
          hash,
          fetchImpl,
        });
        if (pages === 1) {
          if (playlist.name) name = cleanSpotifyText(playlist.name, 160);
          const img = chooseImage(playlist.images?.items?.[0]?.sources || [], 300);
          if (img.url) coverUrl = img.url;
        }
        const content = playlist.content || {};
        const items = Array.isArray(content.items) ? content.items : [];
        const tc = Number(content.totalCount);
        if (Number.isFinite(tc)) totalCount = tc;

        for (const item of items) {
          const mapped = mapPathfinderItem(item);
          if (mapped) {
            tracks.push({
              ...mapped,
              coverUrl: mapped.coverUrl || coverUrl,
              thumbUrl: mapped.thumbUrl || coverUrl,
            });
          }
        }

        offset += items.length;
        if (!items.length) break;
        if (totalCount !== null && offset >= totalCount) break;
        if (totalCount === null && items.length < limit) break;
        if (tracks.length >= cap) {
          truncated = true;
          break;
        }
      }
      if (totalCount !== null && totalCount > tracks.length) truncated = true;

      if (tracks.length > 0 || totalCount === 0) {
        if (truncated) {
          return {
            id,
            name,
            coverUrl,
            tracks,
            truncated: true,
            method: 'pathfinder',
            warning:
              totalCount !== null
                ? `Playlist berisi ${totalCount} lagu; ${tracks.length} lagu pertama diimpor (batas ${cap}).`
                : `Hanya ${tracks.length} lagu pertama yang diimpor (batas ${cap}).`,
          };
        }
        return {
          id,
          name,
          coverUrl,
          tracks,
          truncated: false,
          method: 'pathfinder',
          warning: tracks.length === 0 ? 'Playlist Spotify ini kosong.' : null,
        };
      }
      throw new Error('Spotify tidak mengembalikan daftar lagu');
    } catch (err) {
      logger.warn?.(`[spotify] pathfinder gagal: ${err.message}; fallback ke embed`);
    }
  }

  if (!embedTracks.length) {
    throw new Error(
      'Tidak ada lagu yang bisa dibaca dari playlist Spotify publik ini. Pastikan playlist berisi lagu (bukan podcast/local files) dan publik.',
    );
  }
  const hitCap = embedTracks.length >= SPOTIFY_EMBED_FALLBACK_LIMIT;
  return {
    id,
    name: embed.name,
    coverUrl: embed.coverUrl,
    tracks: embedTracks,
    truncated: hitCap,
    method: 'embed',
    warning: hitCap
      ? 'Daftar lengkap tidak dapat diambil dari Spotify saat ini; hanya lagu dari halaman embed (maksimal 100) yang diimpor.'
      : null,
  };
}
