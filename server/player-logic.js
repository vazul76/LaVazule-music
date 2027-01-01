/** Logika urutan antrean murni (tanpa I/O) agar mudah diuji. */

export function range(n) {
  return Array.from({ length: Math.max(0, n) }, (_, i) => i);
}

export function shuffled(arr, rng = Math.random) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Buat urutan antrean saat mulai memutar.
 * Shuffle: lagu terpilih tetap pertama, sisanya diacak.
 * @returns {{order:number[], orderPos:number}}
 */
export function initialOrder(length, startIndex, shuffle = false, rng = Math.random) {
  if (!Number.isInteger(length) || length <= 0) return { order: [], orderPos: -1 };
  const idx = Math.min(Math.max(0, Number.isInteger(startIndex) ? startIndex : 0), length - 1);
  if (!shuffle) return { order: range(length), orderPos: idx };
  const rest = range(length).filter((i) => i !== idx);
  return { order: [idx, ...shuffled(rest, rng)], orderPos: 0 };
}

/**
 * Toggle shuffle dengan lagu saat ini dipertahankan.
 * Saat shuffle aktif: current jadi elemen pertama order.
 * Saat shuffle dimatikan: kembali ke urutan asli antrean.
 */
export function toggleShuffleOrder(
  { length, queueIndex, order, shuffle },
  rng = Math.random,
) {
  if (!length || length <= 0) return { order: [], orderPos: -1, shuffle: !shuffle };
  if (shuffle) {
    return { order: range(length), orderPos: queueIndex, shuffle: false };
  }
  const current = queueIndex >= 0 ? queueIndex : 0;
  const rest = range(length).filter((i) => i !== current);
  return { order: [current, ...shuffled(rest, rng)], orderPos: 0, shuffle: true };
}

/**
 * Tujuan saat lagu selesai / next manual.
 * @param {{orderPos:number, orderLength:number, repeatMode:'off'|'all'|'one', natural?:boolean}} p
 */
export function nextTarget({ orderPos, orderLength, repeatMode = 'off', natural = false }) {
  if (!orderLength || orderPos < 0) return { kind: 'stop' };
  if (natural && repeatMode === 'one') return { kind: 'repeat' };
  const candidate = orderPos + 1;
  if (candidate < orderLength) return { kind: 'move', orderPos: candidate };
  if (repeatMode === 'all') return { kind: 'move', orderPos: 0 };
  return natural ? { kind: 'stop' } : { kind: 'none' };
}

/**
 * Tujuan saat prev. Posisi > 3 detik = ulang lagu ini dari awal.
 */
export function prevTarget({ orderPos, orderLength, repeatMode = 'off', position = 0 }) {
  if (!orderLength || orderPos < 0) return { kind: 'none' };
  if (position > 3) return { kind: 'restart' };
  const candidate = orderPos - 1;
  if (candidate >= 0) return { kind: 'move', orderPos: candidate };
  if (repeatMode === 'all') return { kind: 'move', orderPos: orderLength - 1 };
  return { kind: 'restart' };
}

export function cycleRepeatMode(mode) {
  if (mode === 'off') return 'all';
  if (mode === 'all') return 'one';
  return 'off';
}
