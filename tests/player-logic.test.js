import test from 'node:test';
import assert from 'node:assert/strict';
import {
  range,
  shuffled,
  initialOrder,
  toggleShuffleOrder,
  nextTarget,
  prevTarget,
  cycleRepeatMode,
} from '../server/player-logic.js';

test('range membuat indeks 0..n-1', () => {
  assert.deepEqual(range(4), [0, 1, 2, 3]);
  assert.deepEqual(range(0), []);
  assert.deepEqual(range(-3), []);
});

test('shuffled tidak mengubah array asli dan memakai rng', () => {
  const src = [1, 2, 3, 4];
  const out = shuffled(src, () => 0);
  assert.deepEqual(out, [2, 3, 4, 1]);
  assert.deepEqual(src, [1, 2, 3, 4]);
  assert.deepEqual(shuffled([]), []);
});

test('initialOrder tanpa shuffle mempertahankan urutan & posisi', () => {
  assert.deepEqual(initialOrder(5, 2, false), { order: [0, 1, 2, 3, 4], orderPos: 2 });
});

test('initialOrder dengan shuffle menaruh lagu terpilih di depan', () => {
  const res = initialOrder(5, 3, true, () => 0.5);
  assert.equal(res.orderPos, 0);
  assert.equal(res.order[0], 3);
  assert.deepEqual(res.order.slice().sort((a, b) => a - b), [0, 1, 2, 3, 4]);
  assert.equal(new Set(res.order).size, 5);
});

test('initialOrder menangani input kosong dan startIndex di luar batas', () => {
  assert.deepEqual(initialOrder(0, 0), { order: [], orderPos: -1 });
  assert.deepEqual(initialOrder(-1, 0), { order: [], orderPos: -1 });
  assert.deepEqual(initialOrder(3, 99, false), { order: [0, 1, 2], orderPos: 2 });
  assert.deepEqual(initialOrder(3, -5, false), { order: [0, 1, 2], orderPos: 0 });
  const sh = initialOrder(3, 99, true, () => 0);
  assert.equal(sh.order[0], 2);
  assert.equal(sh.orderPos, 0);
});

test('toggleShuffleOrder mengaktifkan shuffle dengan lagu saat ini tetap di depan', () => {
  const res = toggleShuffleOrder(
    { length: 5, queueIndex: 2, order: [0, 1, 2, 3, 4], shuffle: false },
    () => 0.5,
  );
  assert.equal(res.shuffle, true);
  assert.equal(res.orderPos, 0);
  assert.equal(res.order[0], 2);
  assert.equal(new Set(res.order).size, 5);
});

test('toggleShuffleOrder menonaktifkan shuffle dan kembali ke urutan asli', () => {
  const res = toggleShuffleOrder({
    length: 5,
    queueIndex: 3,
    order: [3, 0, 4, 1, 2],
    shuffle: true,
  });
  assert.equal(res.shuffle, false);
  assert.deepEqual(res.order, [0, 1, 2, 3, 4]);
  assert.equal(res.orderPos, 3);
});

test('toggleShuffleOrder menangani antrean kosong', () => {
  const res = toggleShuffleOrder({ length: 0, queueIndex: -1, order: [], shuffle: false });
  assert.equal(res.shuffle, true);
  assert.deepEqual(res.order, []);
  assert.equal(res.orderPos, -1);
});

test('nextTarget: natural repeat one mengulang lagu yang sama', () => {
  assert.deepEqual(nextTarget({ orderPos: 1, orderLength: 3, repeatMode: 'one', natural: true }), {
    kind: 'repeat',
  });
});

test('nextTarget: manual next pada repeat one tetap maju', () => {
  assert.deepEqual(nextTarget({ orderPos: 1, orderLength: 3, repeatMode: 'one', natural: false }), {
    kind: 'move',
    orderPos: 2,
  });
});

test('nextTarget: lanjut, ulang semua, berhenti di akhir, dan manual none', () => {
  assert.deepEqual(nextTarget({ orderPos: 0, orderLength: 3, repeatMode: 'off' }), {
    kind: 'move',
    orderPos: 1,
  });
  assert.deepEqual(nextTarget({ orderPos: 2, orderLength: 3, repeatMode: 'all' }), {
    kind: 'move',
    orderPos: 0,
  });
  assert.deepEqual(nextTarget({ orderPos: 2, orderLength: 3, repeatMode: 'all', natural: true }), {
    kind: 'move',
    orderPos: 0,
  });
  assert.deepEqual(nextTarget({ orderPos: 2, orderLength: 3, repeatMode: 'off', natural: true }), {
    kind: 'stop',
  });
  assert.deepEqual(nextTarget({ orderPos: 2, orderLength: 3, repeatMode: 'off', natural: false }), {
    kind: 'none',
  });
  assert.deepEqual(nextTarget({ orderPos: -1, orderLength: 0 }), { kind: 'stop' });
});

test('prevTarget: posisi > 3 detik mengulang lagu dari awal', () => {
  assert.deepEqual(prevTarget({ orderPos: 2, orderLength: 3, position: 3.01 }), { kind: 'restart' });
  assert.deepEqual(
    prevTarget({ orderPos: 2, orderLength: 3, position: 50, repeatMode: 'all' }),
    { kind: 'restart' },
  );
});

test('prevTarget: posisi <= 3 detik mundur ke lagu sebelumnya', () => {
  assert.deepEqual(prevTarget({ orderPos: 2, orderLength: 3, position: 3 }), {
    kind: 'move',
    orderPos: 1,
  });
  assert.deepEqual(prevTarget({ orderPos: 1, orderLength: 3, position: 0 }), {
    kind: 'move',
    orderPos: 0,
  });
});

test('prevTarget: di awal antrean membungkus hanya jika repeat all', () => {
  assert.deepEqual(prevTarget({ orderPos: 0, orderLength: 3, position: 1, repeatMode: 'all' }), {
    kind: 'move',
    orderPos: 2,
  });
  assert.deepEqual(prevTarget({ orderPos: 0, orderLength: 3, position: 1, repeatMode: 'off' }), {
    kind: 'restart',
  });
  assert.deepEqual(prevTarget({ orderPos: 0, orderLength: 3, position: 1, repeatMode: 'one' }), {
    kind: 'restart',
  });
  assert.deepEqual(prevTarget({ orderPos: -1, orderLength: 0 }), { kind: 'none' });
});

test('cycleRepeatMode berputar off → all → one → off', () => {
  assert.equal(cycleRepeatMode('off'), 'all');
  assert.equal(cycleRepeatMode('all'), 'one');
  assert.equal(cycleRepeatMode('one'), 'off');
  assert.equal(cycleRepeatMode('aneh'), 'off');
});
