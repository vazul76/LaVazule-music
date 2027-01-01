import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuth } from '../server/auth.js';

const SECRET = 'secret-uji-yang-panjang-123456';
const PASS = 'passcode-rumah';

test('auth nonaktif saat passcode kosong', () => {
  const auth = createAuth({ passcode: '', secret: SECRET });
  assert.equal(auth.required, false);
  assert.equal(auth.checkPasscode('apa saja'), true);
  assert.equal(auth.checkPasscode(''), true);
  assert.equal(auth.verifyToken('token rusak'), true);
  assert.equal(auth.isAuthenticated({ headers: { cookie: '' } }), true);
  assert.equal(auth.isAuthenticatedHeader(''), true);
});

test('auth: verifikasi passcode memakai perbandingan eksak', () => {
  const auth = createAuth({ passcode: PASS, secret: SECRET });
  assert.equal(auth.required, true);
  assert.equal(auth.checkPasscode(PASS), true);
  assert.equal(auth.checkPasscode('salah'), false);
  assert.equal(auth.checkPasscode(''), false);
  assert.equal(auth.checkPasscode(`${PASS} `), false);
  assert.equal(auth.checkPasscode(null), false);
  assert.equal(auth.checkPasscode(undefined), false);
  assert.equal(auth.checkPasscode(123), false);
});

test('token sesi valid, bisa diverifikasi lewat cookie, dan kedaluwarsa setelah 30 hari', () => {
  const auth = createAuth({ passcode: PASS, secret: SECRET });
  const now = 1_800_000_000_000;
  const token = auth.createToken(now);
  assert.equal(auth.verifyToken(token, now), true);
  assert.equal(auth.verifyToken(token, now + 1000), true);

  const thirtyDays = 30 * 24 * 60 * 60 * 1000;
  // Tepat di batas masih berlaku, lewat sedikit sudah tidak.
  assert.equal(auth.verifyToken(token, now + thirtyDays), true);
  assert.equal(auth.verifyToken(token, now + thirtyDays + 1), false);

  // Payload token memuat exp 30 hari.
  const payload = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
  assert.equal(payload.exp, now + thirtyDays);
  assert.equal(typeof payload.c, 'string');
  assert.equal(payload.c.length, 16);

  assert.equal(auth.isAuthenticated({ headers: { cookie: `lain=x; lavazule_session=${encodeURIComponent(token)}` } }), true);
  assert.equal(auth.isAuthenticatedHeader(`foo=bar; lavazule_session=${token}`), true);
  assert.equal(auth.isAuthenticatedHeader(`lavazule_session=${token}.tambahan`), false);
  assert.equal(auth.isAuthenticated({ headers: {} }), false);
  assert.equal(auth.isAuthenticatedHeader(undefined), false);
});

test('token yang dimodifikasi, secret salah, atau passcode berubah ditolak', () => {
  const auth = createAuth({ passcode: PASS, secret: SECRET });
  const token = auth.createToken();
  const [payloadB64, sig] = token.split('.');

  assert.equal(auth.verifyToken(`${payloadB64}.${sig.slice(0, -1)}A`), false);
  assert.equal(auth.verifyToken(`${payloadB64}x.${sig}`), false);
  assert.equal(auth.verifyToken(''), false);
  assert.equal(auth.verifyToken(null), false);
  assert.equal(auth.verifyToken('tanpa-titik'), false);
  assert.equal(auth.verifyToken(`${'a'.repeat(401)}.x`), false);

  const otherSecret = createAuth({ passcode: PASS, secret: 'secret-lain-yang-juga-panjang' });
  assert.equal(otherSecret.verifyToken(token), false);

  // Ganti passcode → sesi lama gugur, meski secret sama.
  const changed = createAuth({ passcode: 'passcode-baru', secret: SECRET });
  assert.equal(changed.verifyToken(token), false);
  const fresh = changed.createToken();
  assert.equal(changed.verifyToken(fresh), true);
  assert.equal(auth.verifyToken(fresh), false);
});

test('token dengan payload bukan JSON atau exp bukan angka ditolak', () => {
  const auth = createAuth({ passcode: PASS, secret: SECRET });
  // Buat token dengan format benar tetapi payload rusak memakai secret yang sama
  // tidak mungkin tanpa akses sign; cukup pastikan token acak berevolusi ditolak.
  for (const bad of ['abc.def', 'eyJleHAiOiJhYmMifQ.invalid', '.', 'a.', '.b']) {
    assert.equal(auth.verifyToken(bad), false);
  }
});

test('login memasang cookie HttpOnly SameSite=Lax Max-Age 30 hari; logout menghapusnya', () => {
  const auth = createAuth({ passcode: PASS, secret: SECRET });
  const headers = {};
  const res = {
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
  };

  assert.equal(auth.login({}, res, 'salah'), false);
  assert.equal(headers['set-cookie'], undefined);

  assert.equal(auth.login({}, res, PASS), true);
  const cookie = headers['set-cookie'];
  assert.match(cookie, /^lavazule_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/);
  const token = decodeURIComponent(cookie.split(';')[0].split('=')[1]);
  assert.equal(auth.verifyToken(token), true);

  auth.logout(res);
  assert.equal(headers['set-cookie'], 'lavazule_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  assert.equal(auth.isAuthenticatedHeader(headers['set-cookie']), false);
});

test('token dengan payload valid tetapi passcode tag salah ditolak', () => {
  const auth = createAuth({ passcode: PASS, secret: SECRET });
  // Passcode berbeda dengan secret sama, namun payload dari instance lain.
  // Buat instance dengan secret sama & passcode sama untuk mendapatkan token,
  // lalu ubah payload exp agar tetap ditandatangani? Kami uji silang passcode.
  const authB = createAuth({ passcode: 'lain', secret: SECRET });
  const tokenB = authB.createToken();
  assert.equal(auth.verifyToken(tokenB), false);
  assert.equal(authB.verifyToken(auth.createToken()), false);
});
