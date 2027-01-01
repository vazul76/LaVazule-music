import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSpotifyPlaylistId,
  cleanSpotifyText,
  chooseImage,
  extractEmbedData,
  mapEmbedTrack,
  mapPathfinderItem,
  importSpotifyPlaylist,
  SPOTIFY_EMBED_FALLBACK_LIMIT,
  SPOTIFY_PATHFINDER_URL,
  SPOTIFY_IMPORT_CAP,
} from '../server/spotify-public.js';

const quietLogger = { warn() {} };

function embedEntry(i, { withType = true } = {}) {
  return {
    uri: `spotify:track:embedTrack${String(i).padStart(4, '0')}`,
    ...(withType ? { entityType: 'track' } : {}),
    title: `Lagu Embed ${i}`,
    subtitle: `Artis ${i}`,
    duration: 180000 + i * 1000,
  };
}

function embedHtml({
  name = 'Playlist Embed',
  tracks = [embedEntry(1)],
  token = 'anon-token-123',
  expiresAt = Date.now() + 60 * 60 * 1000,
  anonymous = true,
  coverUrl = 'https://i.scdn.co/image/embed-cover',
} = {}) {
  const data = {
    props: {
      pageProps: {
        state: {
          data: {
            entity: {
              name,
              coverArt: { sources: [{ url: coverUrl, width: 300 }, { url: 'https://i.scdn.co/image/thumb', width: 64 }] },
              trackList: tracks,
            },
          },
          settings: {
            clientId: 'client-id-uji',
            session: {
              accessToken: token,
              accessTokenExpirationTimestampMs: expiresAt,
              isAnonymous: anonymous,
            },
          },
        },
      },
    },
  };
  return `<html><head><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script></head><body></body></html>`;
}

function pathfinderItem(i, { artist = `Artis PF ${i}`, album = `Album ${i}` } = {}) {
  return {
    itemV2: {
      data: {
        __typename: 'Track',
        uri: `spotify:track:pfTrack${String(i).padStart(6, '0')}`,
        name: `Lagu PF ${i}`,
        artists: { items: [{ profile: { name: artist } }] },
        albumOfTrack: {
          name: album,
          artists: { items: [] },
          coverArt: { sources: [{ url: `https://i.scdn.co/image/pf-${i}-300`, width: 300 }, { url: `https://i.scdn.co/image/pf-${i}-64`, width: 64 }] },
        },
        trackDuration: { totalMilliseconds: 200000 + i },
      },
    },
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

test('helper dasar: ID, teks, dan pemilihan gambar', () => {
  assert.equal(isSpotifyPlaylistId('37i9dQZF1DXcBWIGoYBM5M'), true);
  assert.equal(isSpotifyPlaylistId('abc'), false);
  assert.equal(isSpotifyPlaylistId(''), false);
  assert.equal(isSpotifyPlaylistId('a'.repeat(41)), false);
  assert.equal(isSpotifyPlaylistId(1234567890123), true);

  assert.equal(cleanSpotifyText('  Halo\u00a0\u00a0Dunia \n\t ini  '), 'Halo Dunia ini');
  assert.equal(cleanSpotifyText('x'.repeat(400)).length, 220);
  assert.equal(cleanSpotifyText('x'.repeat(400), 10).length, 10);
  assert.equal(cleanSpotifyText(null), '');

  assert.deepEqual(chooseImage([]), { url: '', thumbUrl: '' });
  assert.deepEqual(chooseImage(null), { url: '', thumbUrl: '' });
  assert.deepEqual(
    chooseImage([
      { url: 'ftp://salah', width: 500 },
      { url: 'https://i.scdn.co/64', width: 64 },
      { url: 'https://i.scdn.co/640', width: 640 },
      { url: 'https://i.scdn.co/160', width: 160 },
    ]),
    { url: 'https://i.scdn.co/640', thumbUrl: 'https://i.scdn.co/64' },
  );
  // Tidak ada yang >= 300 → ambil yang terbesar; thumb ambil >= 64 pertama
  assert.deepEqual(
    chooseImage([
      { url: 'https://i.scdn.co/a', width: 160 },
      { url: 'https://i.scdn.co/b', width: 64 },
    ]),
    { url: 'https://i.scdn.co/a', thumbUrl: 'https://i.scdn.co/b' },
  );
  // Tanpa lebar valid → fallback 0
  assert.deepEqual(chooseImage([{ url: 'https://i.scdn.co/x' }]), {
    url: 'https://i.scdn.co/x',
    thumbUrl: 'https://i.scdn.co/x',
  });
});

test('extractEmbedData membaca __NEXT_DATA__ dengan benar', () => {
  const expiresAt = Date.now() + 100000;
  const html = embedHtml({
    name: '  Top   Hits  ',
    tracks: [embedEntry(1), embedEntry(2)],
    token: 'tok',
    expiresAt,
  });
  const data = extractEmbedData(html);
  assert.equal(data.name, 'Top Hits');
  assert.equal(data.coverUrl, 'https://i.scdn.co/image/embed-cover');
  assert.equal(data.accessToken, 'tok');
  assert.equal(data.expiresAt, expiresAt);
  assert.equal(data.clientId, 'client-id-uji');
  assert.equal(data.isAnonymous, true);
  assert.equal(data.embedTracks.length, 2);

  assert.throws(() => extractEmbedData('<html></html>'), /tidak ditemukan/);
  assert.throws(
    () => extractEmbedData('<script id="__NEXT_DATA__" type="application/json">{rusak</script>'),
    /tidak dapat dibaca/,
  );
});

test('mapEmbedTrack memetakan track embed dan menolak yang tidak valid', () => {
  const t = mapEmbedTrack(embedEntry(5), { coverUrl: 'https://i.scdn.co/cover' });
  assert.deepEqual(t, {
    id: 'sp_embedTrack0005',
    source: 'spotify',
    spotifyId: 'embedTrack0005',
    title: 'Lagu Embed 5',
    artist: 'Artis 5',
    durationSeconds: 185,
    coverUrl: 'https://i.scdn.co/cover',
    thumbUrl: 'https://i.scdn.co/cover',
  });

  const noType = mapEmbedTrack(embedEntry(6, { withType: false }));
  assert.equal(noType.spotifyId, 'embedTrack0006');
  assert.equal(mapEmbedTrack({ ...embedEntry(7), entityType: 'episode' }), null);
  assert.equal(mapEmbedTrack({ ...embedEntry(8), uri: 'spotify:episode:abc' }), null);
  assert.equal(mapEmbedTrack({ ...embedEntry(9), title: '   ' }), null);
  assert.equal(mapEmbedTrack({ ...embedEntry(10), subtitle: '' }).artist, 'Unknown');
  assert.equal(mapEmbedTrack(null), null);
  assert.equal(mapEmbedTrack({ ...embedEntry(11), duration: 'x' }).durationSeconds, 0);
});

test('mapPathfinderItem memetakan track GraphQL dan menolak non-track', () => {
  const t = mapPathfinderItem(pathfinderItem(1));
  assert.equal(t.id, 'sp_pfTrack000001');
  assert.equal(t.source, 'spotify');
  assert.equal(t.title, 'Lagu PF 1');
  assert.equal(t.artist, 'Artis PF 1');
  assert.equal(t.album, 'Album 1');
  assert.equal(t.durationSeconds, 200);
  assert.equal(t.coverUrl, 'https://i.scdn.co/image/pf-1-300');
  assert.equal(t.thumbUrl, 'https://i.scdn.co/image/pf-1-64');

  const multi = pathfinderItem(2);
  multi.itemV2.data.artists.items = [{ profile: { name: 'A' } }, { profile: { name: 'B' } }];
  assert.equal(mapPathfinderItem(multi).artist, 'A, B');

  // Fallback ke artis album bila artists kosong
  const albumArtist = pathfinderItem(3);
  albumArtist.itemV2.data.artists.items = [];
  albumArtist.itemV2.data.albumOfTrack.artists = { items: [{ profile: { name: 'Album Artist' } }] };
  assert.equal(mapPathfinderItem(albumArtist).artist, 'Album Artist');

  // Tanpa artis sama sekali
  const noArtist = pathfinderItem(4);
  noArtist.itemV2.data.artists.items = [];
  assert.equal(mapPathfinderItem(noArtist).artist, 'Unknown');

  // Tanpa album → field album tidak ada
  const noAlbum = pathfinderItem(5);
  noAlbum.itemV2.data.albumOfTrack.name = '';
  assert.equal('album' in mapPathfinderItem(noAlbum), false);

  assert.equal(mapPathfinderItem({ itemV2: { data: { __typename: 'Episode', uri: 'spotify:episode:x', name: 'X' } } }), null);
  assert.equal(mapPathfinderItem({ itemV2: { data: null } }), null);
  assert.equal(mapPathfinderItem(null), null);
});

test('importSpotifyPlaylist: pathfinder sukses penuh (tanpa warning)', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/embed/playlist/')) {
      return new Response(embedHtml({ name: 'Dari Embed', token: 'token-abc' }), { status: 200 });
    }
    assert.ok(String(url).startsWith(`${SPOTIFY_PATHFINDER_URL}?`));
    assert.equal(options.headers.Authorization, 'Bearer token-abc');
    const vars = JSON.parse(new URL(url).searchParams.get('variables'));
    assert.equal(vars.uri, 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M');
    assert.equal(vars.limit, 100);
    assert.equal(vars.offset, 0);
    assert.equal(vars.enableWatchFeedEntrypoint, false);
    const ext = JSON.parse(new URL(url).searchParams.get('extensions'));
    assert.equal(ext.persistedQuery.version, 1);
    return jsonResponse({
      data: {
        playlistV2: {
          name: 'Nama Pathfinder',
          images: { items: [{ sources: [{ url: 'https://i.scdn.co/image/pf-cover', width: 300 }] }] },
          content: { totalCount: 2, items: [pathfinderItem(1), pathfinderItem(2)] },
        },
      },
    });
  };

  const res = await importSpotifyPlaylist('37i9dQZF1DXcBWIGoYBM5M', { fetchImpl, logger: quietLogger });
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /^https:\/\/open\.spotify\.com\/embed\/playlist\/37i9dQZF1DXcBWIGoYBM5M$/);
  assert.equal(res.method, 'pathfinder');
  assert.equal(res.name, 'Nama Pathfinder');
  assert.equal(res.coverUrl, 'https://i.scdn.co/image/pf-cover');
  assert.equal(res.tracks.length, 2);
  assert.equal(res.truncated, false);
  assert.equal(res.warning, null);
  assert.equal(res.tracks[0].spotifyId, 'pfTrack000001');
  assert.equal(res.id, '37i9dQZF1DXcBWIGoYBM5M');
});

test('importSpotifyPlaylist: paginasi pathfinder, cap, dan truncated warning', async () => {
  const pfCalls = [];
  const total = 230;
  const cap = 150;
  const fetchImpl = async (url) => {
    if (String(url).includes('/embed/playlist/')) {
      return new Response(embedHtml({ token: 'tok', tracks: [embedEntry(1)] }), { status: 200 });
    }
    const vars = JSON.parse(new URL(url).searchParams.get('variables'));
    pfCalls.push({ offset: vars.offset, limit: vars.limit });
    const items = [];
    for (let i = vars.offset; i < Math.min(total, vars.offset + vars.limit); i += 1) {
      items.push(pathfinderItem(i));
    }
    return jsonResponse({
      data: {
        playlistV2: {
          name: 'Playlist Besar',
          content: { totalCount: total, items },
        },
      },
    });
  };

  const res = await importSpotifyPlaylist('37i9dQZF1DXcBWIGoYBM5M', { fetchImpl, logger: quietLogger, cap });
  assert.deepEqual(pfCalls, [
    { offset: 0, limit: 100 },
    { offset: 100, limit: 50 },
  ]);
  assert.equal(res.method, 'pathfinder');
  assert.equal(res.tracks.length, 150);
  assert.equal(res.truncated, true);
  assert.match(res.warning, /230 lagu/);
  assert.match(res.warning, /150 lagu pertama/);
  assert.match(res.warning, /batas 150/);
  assert.equal(res.tracks[0].spotifyId, 'pfTrack000000');
  assert.equal(res.tracks[149].spotifyId, 'pfTrack000149');
});

test('importSpotifyPlaylist: halaman pathfinder kedua gagal → fallback ke embed 100 lagu + warning', async () => {
  const warnings = [];
  let pfCount = 0;
  const embedTracks = Array.from({ length: SPOTIFY_EMBED_FALLBACK_LIMIT }, (_, i) => embedEntry(i + 1));
  const fetchImpl = async (url) => {
    if (String(url).includes('/embed/playlist/')) {
      return new Response(embedHtml({ name: 'Embed 100', token: 'tok', tracks: embedTracks }), { status: 200 });
    }
    pfCount += 1;
    return jsonResponse({ errors: [{ message: 'PersistedQueryNotFound' }] }, 400);
  };
  const res = await importSpotifyPlaylist('37i9dQZF1DXcBWIGoYBM5M', {
    fetchImpl,
    logger: { warn: (m) => warnings.push(m) },
  });
  assert.equal(pfCount, 1);
  assert.equal(res.method, 'embed');
  assert.equal(res.name, 'Embed 100');
  assert.equal(res.tracks.length, 100);
  assert.equal(res.truncated, true);
  assert.match(res.warning, /maksimal 100/);
  assert.equal(res.tracks[0].source, 'spotify');
  assert.ok(warnings.some((w) => w.includes('pathfinder gagal')));
});

test('importSpotifyPlaylist: fallback embed dengan < 100 lagu tidak dianggap truncated', async () => {
  const fetchImpl = async (url) => {
    if (String(url).includes('/embed/playlist/')) {
      return new Response(embedHtml({ name: 'Embed Kecil', token: '', tracks: [embedEntry(1), embedEntry(2)] }), { status: 200 });
    }
    throw new Error('pathfinder tidak boleh dipanggil tanpa token');
  };
  const res = await importSpotifyPlaylist('37i9dQZF1DXcBWIGoYBM5M', { fetchImpl, logger: quietLogger });
  assert.equal(res.method, 'embed');
  assert.equal(res.tracks.length, 2);
  assert.equal(res.truncated, false);
  assert.equal(res.warning, null);
});

test('importSpotifyPlaylist: token kedaluwarsa melewati pathfinder', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    return new Response(
      embedHtml({ token: 'tok', expiresAt: Date.now() - 1000, tracks: [embedEntry(1)] }),
      { status: 200 },
    );
  };
  const res = await importSpotifyPlaylist('37i9dQZF1DXcBWIGoYBM5M', { fetchImpl, logger: quietLogger });
  assert.equal(calls.length, 1);
  assert.equal(res.method, 'embed');
  assert.equal(res.tracks.length, 1);
});

test('importSpotifyPlaylist: playlist kosong dari pathfinder dianggap sukses kosong', async () => {
  const fetchImpl = async (url) => {
    if (String(url).includes('/embed/playlist/')) {
      return new Response(embedHtml({ token: 'tok', tracks: [] }), { status: 200 });
    }
    return jsonResponse({
      data: { playlistV2: { name: 'Kosong', content: { totalCount: 0, items: [] } } },
    });
  };
  const res = await importSpotifyPlaylist('37i9dQZF1DXcBWIGoYBM5M', { fetchImpl, logger: quietLogger });
  assert.equal(res.method, 'pathfinder');
  assert.deepEqual(res.tracks, []);
  assert.equal(res.truncated, false);
  assert.match(res.warning, /kosong/);
});

test('importSpotifyPlaylist: error embed 404, tanpa track, dan ID invalid', async () => {
  await assert.rejects(
    () => importSpotifyPlaylist('pendek', { logger: quietLogger }),
    /ID playlist Spotify tidak valid/,
  );

  const fetch404 = async () => new Response('not found', { status: 404 });
  await assert.rejects(
    () => importSpotifyPlaylist('37i9dQZF1DXcBWIGoYBM5M', { fetchImpl: fetch404, logger: quietLogger }),
    (err) => /Gagal mengambil playlist Spotify publik/.test(err.message) && /tidak ditemukan atau tidak publik/.test(err.message),
  );

  // Embed ada token tapi tanpa track, pathfinder error → tidak ada lagu yang bisa dibaca.
  const fetchNoTracks = async (url) => {
    if (String(url).includes('/embed/playlist/')) {
      return new Response(embedHtml({ token: 'tok', tracks: [] }), { status: 200 });
    }
    return jsonResponse({ data: { playlistV2: {} } });
  };
  await assert.rejects(
    () => importSpotifyPlaylist('37i9dQZF1DXcBWIGoYBM5M', { fetchImpl: fetchNoTracks, logger: quietLogger }),
    /Tidak ada lagu yang bisa dibaca/,
  );
});

test('importSpotifyPlaylist: konstanta batas sesuai dokumentasi', () => {
  assert.equal(SPOTIFY_EMBED_FALLBACK_LIMIT, 100);
  assert.equal(SPOTIFY_IMPORT_CAP, 1000);
});
