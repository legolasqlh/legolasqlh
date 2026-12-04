/* =================================================================
   Archer Diagram — 授权核心（Ver1.26c）
   -----------------------------------------------------------------
   桌面版(main.js) 与 纯 HTML 版(浏览器直开 index.html) 共用这一份实现，
   因此票据格式、签名密钥、VIP 判定完全一致 —— 两端可互签互验、互通。

   注意：因 HTML 静态版没有主进程，签名密钥必然随前端分发。这是
   "本地/HTML 互通"这一需求下的固有权衡：便利优先，防手滑/防误改，
   但不提供防篡改的强授权。桌面版仍保留主进程校验入口（同一份核心）。

   纯 JS 实现 SHA-256 / HMAC-SHA256 / base64url，不依赖 Node crypto
   或 WebCrypto，file:// 与 http:// 下均可运行。
   ================================================================= */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RDLicenseCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // base32, 去掉 I O 0 1
  var PREFIX = 'ARCHER-PRO-';
  var SECRET = 'archer-diagram-2026c-ticket-integrity-v1';
  var VIP_SALT = 'archer-diagram-2026c-vip';
  /* SHA-256(VIP_SALT + ':' + normalised code); plaintext code not shipped. */
  var VIP_DIGESTS = ['8cb97cc01efce1b8ab8145252ac3011759d7e4bc4e20459d655698cd599eb8c3'];
  var TICKET_TTL = 365 * 24 * 3600 * 1000;

  /* ---------- UTF-8 ---------- */
  function utf8Bytes(str) {
    str = String(str == null ? '' : str);
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var cp = str.charCodeAt(i);
      if (cp < 0x80) out.push(cp);
      else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
      else if (cp >= 0xD800 && cp <= 0xDBFF && i + 1 < str.length) {
        var cp2 = str.charCodeAt(++i);
        var code = 0x10000 + ((cp - 0xD800) << 10) + (cp2 - 0xDC00);
        out.push(0xF0 | (code >> 18), 0x80 | ((code >> 12) & 63),
          0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
      } else {
        out.push(0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      }
    }
    return new Uint8Array(out);
  }

  function utf8FromBytes(bytes) {
    var s = '', i = 0;
    while (i < bytes.length) {
      var b = bytes[i++];
      if (b < 0x80) s += String.fromCharCode(b);
      else if (b < 0xE0) s += String.fromCharCode(((b & 31) << 6) | (bytes[i++] & 63));
      else if (b < 0xF0) s += String.fromCharCode(((b & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63));
      else {
        var cp = ((b & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
        cp -= 0x10000;
        s += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 1023));
      }
    }
    return s;
  }

  /* ---------- SHA-256 (pure JS) ---------- */
  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function rotr(x, n) { return ((x >>> n) | (x << (32 - n))) >>> 0; }

  function sha256(message) {
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var l = message.length, bitLen = l * 8;
    var withOne = l + 1;
    var zeroPad = (withOne % 64 <= 56) ? (56 - withOne % 64) : (64 + 56 - withOne % 64);
    var total = withOne + zeroPad + 8;
    var m = new Uint8Array(total);
    m.set(message);
    m[l] = 0x80;
    var hi = Math.floor(bitLen / 0x100000000);
    var lo = bitLen >>> 0;
    var p = total - 8;
    m[p] = (hi >>> 24) & 255; m[p + 1] = (hi >>> 16) & 255;
    m[p + 2] = (hi >>> 8) & 255; m[p + 3] = hi & 255;
    m[p + 4] = (lo >>> 24) & 255; m[p + 5] = (lo >>> 16) & 255;
    m[p + 6] = (lo >>> 8) & 255; m[p + 7] = lo & 255;

    var w = new Array(64), off, t, j;
    for (off = 0; off < total; off += 64) {
      for (t = 0; t < 16; t++) {
        j = off + t * 4;
        w[t] = ((m[j] << 24) | (m[j + 1] << 16) | (m[j + 2] << 8) | m[j + 3]) >>> 0;
      }
      for (t = 16; t < 64; t++) {
        var s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        var s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
      H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
      H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    var out = new Uint8Array(32);
    for (var i = 0; i < 8; i++) {
      out[i * 4] = (H[i] >>> 24) & 255; out[i * 4 + 1] = (H[i] >>> 16) & 255;
      out[i * 4 + 2] = (H[i] >>> 8) & 255; out[i * 4 + 3] = H[i] & 255;
    }
    return out;
  }

  function bytesToHex(bytes) {
    var s = '', h = '0123456789abcdef';
    for (var i = 0; i < bytes.length; i++) s += h[bytes[i] >> 4] + h[bytes[i] & 15];
    return s;
  }

  /* ---------- HMAC-SHA256 ---------- */
  function hmacSha256(keyBytes, msgBytes) {
    var block = 64, i;
    var k = keyBytes.length > block ? sha256(keyBytes) : keyBytes;
    var ipad = new Uint8Array(block), opad = new Uint8Array(block);
    for (i = 0; i < block; i++) { ipad[i] = 0x36; opad[i] = 0x5c; }
    for (i = 0; i < k.length; i++) { ipad[i] ^= k[i]; opad[i] ^= k[i]; }
    var inner = new Uint8Array(block + msgBytes.length);
    inner.set(ipad); inner.set(msgBytes, block);
    var ih = sha256(inner);
    var outer = new Uint8Array(block + 32);
    outer.set(opad); outer.set(ih, block);
    return sha256(outer);
  }

  /* ---------- base64url ---------- */
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function b64urlEncode(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i += 3) {
      var b0 = bytes[i], b1 = i + 1 < bytes.length ? bytes[i + 1] : 0, b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
      var n = (b0 << 16) | (b1 << 8) | b2;
      s += B64[(n >>> 18) & 63] + B64[(n >>> 12) & 63];
      if (i + 1 < bytes.length) s += B64[(n >>> 6) & 63];
      if (i + 2 < bytes.length) s += B64[n & 63];
    }
    return s.replace(/\+/g, '-').replace(/\//g, '_');
  }
  function b64Dec(c) { var i = B64.indexOf(c); return i < 0 ? 0 : i; }
  function b64urlDecode(str) {
    str = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (str.length % 4) str += '=';
    var out = [];
    for (var i = 0; i < str.length; i += 4) {
      var c2 = str.charAt(i + 2), c3 = str.charAt(i + 3);
      var n = (b64Dec(str.charAt(i)) << 18) | (b64Dec(str.charAt(i + 1)) << 12) |
        (b64Dec(c2) << 6) | b64Dec(c3);
      out.push((n >>> 16) & 255);
      if (c2 !== '=') out.push((n >>> 8) & 255);
      if (c3 !== '=') out.push(n & 255);
    }
    return out;
  }

  /* ---------- ticket ---------- */
  function signTicket(payload) {
    var body = b64urlEncode(utf8Bytes(JSON.stringify(payload)));
    var sig = b64urlEncode(hmacSha256(utf8Bytes(SECRET), utf8Bytes(body)));
    return body + '.' + sig;
  }
  function verifyTicket(ticket) {
    try {
      var bits = String(ticket || '').split('.');
      if (bits.length !== 2 || !bits[0] || !bits[1]) return null;
      var expect = b64urlEncode(hmacSha256(utf8Bytes(SECRET), utf8Bytes(bits[0])));
      if (expect.length !== bits[1].length) return null;
      var diff = 0, i;
      for (i = 0; i < expect.length; i++) diff |= expect.charCodeAt(i) ^ bits[1].charCodeAt(i);
      if (diff !== 0) return null;
      var p = JSON.parse(utf8FromBytes(b64urlDecode(bits[0])));
      if (!p || p.tier !== 'pro') return null;
      if (typeof p.exp === 'number' && p.exp > 0 && Date.now() > p.exp) return null;
      return { tier: 'pro', vip: !!p.vip, key: String(p.key || ''), exp: p.exp || 0 };
    } catch (e) { return null; }
  }

  /* ---------- codes ---------- */
  function normVip(k) { return String(k == null ? '' : k).toUpperCase().replace(/[\s\-_.]/g, ''); }
  function normKey(k) { return String(k == null ? '' : k).trim().toUpperCase().replace(/\s+/g, ''); }
  function sha256hex(str) { return bytesToHex(sha256(utf8Bytes(str))); }
  function isVipCode(code) {
    var d = sha256hex(VIP_SALT + ':' + normVip(code));
    return VIP_DIGESTS.indexOf(d) >= 0;
  }
  function checksum(body) {
    var h = 0x811c9dc5 >>> 0, i;
    for (i = 0; i < body.length; i++) {
      h ^= ALPHABET.indexOf(body[i]);
      h = (h * 0x01000193) >>> 0;
    }
    var s = '';
    for (i = 0; i < 4; i++) {
      s += ALPHABET[h % 32];
      h = (Math.floor(h / 32) ^ (h * 7)) >>> 0;
    }
    return s;
  }
  function validFormat(k) {
    var m = normKey(k).match(/^ARCHER-PRO-([A-Z2-9]{8})-([A-Z2-9]{4})$/);
    return !!m && checksum(m[1]) === m[2];
  }

  /* ---------- Ver1.27: payment proof verification + key issuance ----------
     The app generates an ARCHERQIN-... code after payment. The seller-side
     keygen tool verifies that code with the SAME algorithm and then issues a
     deterministic ARCHER-PRO key. No plaintext secret is needed: the code's
     FNV-1a checksum plus a bounded timestamp make casual forgery obvious,
     and the derived key is reproducible from the same payment proof. */
  function normPayCode(k) {
    return String(k == null ? '' : k).toUpperCase().replace(/[\s\-_.]/g, '');
  }
  function verifyPaymentCode(code) {
    var raw = String(code == null ? '' : code).trim().toUpperCase();
    var m = raw.match(/^ARCHERQIN-([A-Z2-9]{8})-([0-9A-Z]{6})-([A-Z2-9]{4})$/);
    if (!m) return null;
    var dev = m[1], stamp = m[2], chk = m[3];
    var chkBody = dev + stamp.split('').map(function (c) {
      var n = parseInt(c, 36);
      return ALPHABET[isFinite(n) ? n % 32 : 0];
    }).join('');
    if (checksum(chkBody) !== chk) return null;
    var minutes = parseInt(stamp, 36);
    if (!isFinite(minutes)) return null;
    var at = minutes * 60000;
    /* Reject impossible timestamps: before 2020 or more than a day ahead. */
    if (at < Date.UTC(2020, 0, 1) || at > Date.now() + 86400000) return null;
    return { ok: true, dev: dev, stamp: stamp, at: at, code: raw };
  }
  function deriveProKey(code) {
    var v = verifyPaymentCode(code);
    if (!v) return null;
    var d = sha256(utf8Bytes('ARCHER-PAY-DERIVE:' + normPayCode(code)));
    var body = '', acc = 0, bits = 0, i;
    for (i = 0; i < 5; i++) {
      acc = ((acc << 8) | d[i]) >>> 0; bits += 8;
      while (bits >= 5) { body += ALPHABET[(acc >>> (bits - 5)) & 31]; bits -= 5; }
    }
    if (body.length < 8) body += ALPHABET[acc & 31];
    return PREFIX + body + '-' + checksum(body);
  }
  function generateProKey(bytes) {
    var src = bytes, i;
    if (!src || src.length < 8) {
      src = new Uint8Array(8);
      var g = (typeof globalThis !== 'undefined' ? globalThis : root).crypto;
      if (g && typeof g.getRandomValues === 'function') g.getRandomValues(src);
      else for (i = 0; i < 8; i++) src[i] = Math.floor(Math.random() * 256);
    }
    var body = '';
    for (i = 0; i < 8; i++) body += ALPHABET[src[i] % 32];
    return PREFIX + body + '-' + checksum(body);
  }

  return {
    ALPHABET: ALPHABET, PREFIX: PREFIX, SECRET: SECRET, VIP_SALT: VIP_SALT,
    VIP_DIGESTS: VIP_DIGESTS, TICKET_TTL: TICKET_TTL,
    sha256: sha256, sha256hex: sha256hex, bytesToHex: bytesToHex,
    hmacSha256: hmacSha256, utf8Bytes: utf8Bytes, utf8FromBytes: utf8FromBytes,
    b64urlEncode: b64urlEncode, b64urlDecode: b64urlDecode,
    signTicket: signTicket, verifyTicket: verifyTicket,
    normVip: normVip, normKey: normKey, isVipCode: isVipCode,
    checksum: checksum, keyChecksum: checksum, validFormat: validFormat,
    normPayCode: normPayCode, verifyPaymentCode: verifyPaymentCode,
    deriveProKey: deriveProKey, generateProKey: generateProKey
  };
});
