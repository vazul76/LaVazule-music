import crypto from 'node:crypto';

const COOKIE_NAME = 'lavazule_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest();
}

function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx < 1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Auth passcode opsional. Jika passcode kosong, required=false dan semua request lolos.
 * Cookie sesi: payload base64url + HMAC-SHA256, HttpOnly, SameSite=Lax.
 */
export function createAuth({ passcode = '', secret = '' }) {
  const code = String(passcode || '');
  const required = code.length > 0;
  const key = sha256(`lavazule-music-session:${secret}`);
  // Ikat sesi dengan passcode saat ini: ganti passcode = sesi lama gugur.
  const codeTag = crypto.createHash('sha256').update(`code:${code}`).digest('hex').slice(0, 16);

  function sign(payloadB64) {
    return crypto.createHmac('sha256', key).update(payloadB64).digest('base64url');
  }

  function safeEqual(a, b) {
    const ab = Buffer.from(String(a));
    const bb = Buffer.from(String(b));
    if (ab.length !== bb.length) {
      // bandingkan dummy agar waktu relatif konstan
      crypto.timingSafeEqual(ab, ab);
      return false;
    }
    return crypto.timingSafeEqual(ab, bb);
  }

  function checkPasscode(input) {
    if (!required) return true;
    const a = sha256(String(input ?? ''));
    const b = sha256(code);
    return crypto.timingSafeEqual(a, b);
  }

  function createToken(now = Date.now()) {
    const payload = { exp: now + SESSION_TTL_MS, c: codeTag };
    const payloadB64 = b64url(JSON.stringify(payload));
    return `${payloadB64}.${sign(payloadB64)}`;
  }

  function verifyToken(token, now = Date.now()) {
    if (!required) return true;
    if (typeof token !== 'string' || token.length > 400) return false;
    const dot = token.lastIndexOf('.');
    if (dot <= 0) return false;
    const payloadB64 = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expected = sign(payloadB64);
    if (!safeEqual(sig, expected)) return false;
    try {
      const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
      if (!payload || typeof payload.exp !== 'number' || payload.exp < now) return false;
      if (payload.c !== codeTag) return false;
      return true;
    } catch {
      return false;
    }
  }

  function extractToken(req) {
    const cookies = parseCookies(req?.headers?.cookie || '');
    return cookies[COOKIE_NAME] || '';
  }

  function isAuthenticated(req) {
    if (!required) return true;
    return verifyToken(extractToken(req));
  }

  function isAuthenticatedHeader(cookieHeader) {
    if (!required) return true;
    const cookies = parseCookies(cookieHeader || '');
    return verifyToken(cookies[COOKIE_NAME] || '');
  }

  function sessionCookie(token) {
    return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(
      SESSION_TTL_MS / 1000,
    )}`;
  }

  function clearCookie() {
    return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  }

  function login(req, res, input) {
    if (!checkPasscode(input)) return false;
    res.setHeader('Set-Cookie', sessionCookie(createToken()));
    return true;
  }

  function logout(res) {
    res.setHeader('Set-Cookie', clearCookie());
  }

  return {
    required,
    checkPasscode,
    createToken,
    verifyToken,
    isAuthenticated,
    isAuthenticatedHeader,
    login,
    logout,
  };
}
