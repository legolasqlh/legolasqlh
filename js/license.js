/* =================================================================
   Archer Diagram — 授权模块（Ver1.26c 本地 / HTML 互通）
   -----------------------------------------------------------------
   Ver1.26c 起，桌面版与纯 HTML 版共用 js/license-core.js：同一套密钥、
   同一套票据格式。因此：
   1) HTML 版（浏览器直开，无主进程桥）输入 VIP 密码也能本地校验并签发
      票据，立即变成 VIP；桌面版同样认这张票据。明文口令不写入代码，只存摘要。
   2) 授权票据可导出为一段文本 / 导入，一端激活后可搬到另一端，互通。
   3) 有主进程桥时优先走主进程 verify（防篡改）；无桥时用同一份 core 在
      本地验签（静态 HTML 的固有权衡：签名密钥随前端分发，便利优先）。
   4) 票据过期或签名不符立即降级；写失败会提示用户，不再静默吞掉。
   ================================================================= */
(function (global) {
  'use strict';

  /* Shared with the desktop main process: identical VIP digest, ticket
     secret and HMAC. Loaded before this file via <script defer>. */
  const LC = global.RDLicenseCore || null;

  const KEY = 'archer.license';
  const HWID_KEY = 'archer.hwid';
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // base32，去掉 I O 0 1
  const PREFIX = 'ARCHER-PRO-';
  const DEFAULT_ACTIVATION_URL = 'https://activation.example.com/api';

  /* Server/bridge configuration. Loading is async because the sandbox
     preload can no longer read files itself. */
  let cfg = {};
  let packaged = false;
  try {
    if (global.archerConfig && typeof global.archerConfig.get === 'function') {
      global.archerConfig.get().then(function (c) {
        if (c) { cfg = c; packaged = !!c.packaged; }
      }).catch(function () { });
    } else if (global.archerConfig) {
      cfg = global.archerConfig;
      packaged = !!cfg.packaged;
    }
  } catch (e) { console.warn('[Archer] license config bridge unavailable', e); }

  function normVip(k) { return String(k == null ? '' : k).toUpperCase().replace(/[\s\-_.]/g, ''); }
  function normKey(k) { return String(k == null ? '' : k).trim().toUpperCase().replace(/\s+/g, ''); }

  function checksum(body) {
    let h = 0x811c9dc5 >>> 0;
    for (let i = 0; i < body.length; i++) {
      h ^= ALPHABET.indexOf(body[i]);
      h = (h * 0x01000193) >>> 0;
    }
    let s = '';
    for (let i = 0; i < 4; i++) {
      s += ALPHABET[h % 32];
      h = (Math.floor(h / 32) ^ (h * 7)) >>> 0;
    }
    return s;
  }

  function validFormat(k) {
    const m = normKey(k).match(/^ARCHER-PRO-([A-Z2-9]{8})-([A-Z2-9]{4})$/);
    if (!m) return false;
    return checksum(m[1]) === m[2];
  }

  /* ---------- persistence ---------- */
  function read() {
    try {
      const rec = JSON.parse(localStorage.getItem(KEY) || 'null');
      return (rec && typeof rec === 'object') ? rec : null;
    } catch (e) { console.warn('[Archer] license state unreadable', e); return null; }
  }

  function notifyWriteFailure(err) {
    console.warn('[Archer] license state write failed', err);
    try {
      if (global.RDExport && global.RDExport.toast)
        global.RDExport.toast('授权状态保存失败，请检查本地存储权限');
    } catch (e) { console.warn('[Archer] ignored error', e); }
  }

  function write(rec) {
    try {
      if (rec) localStorage.setItem(KEY, JSON.stringify(rec));
      else localStorage.removeItem(KEY);
      return true;
    } catch (e) { notifyWriteFailure(e); return false; }
  }

  /* ---------- device fingerprint (stable per install) ---------- */
  function hwid() {
    try {
      let id = localStorage.getItem(HWID_KEY);
      if (id) return id;
      const g = global.crypto && global.crypto.randomUUID ? global.crypto.randomUUID()
        : 'h-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      localStorage.setItem(HWID_KEY, g);
      return g;
    } catch (e) { return 'anon'; }
  }

  /* ---------- activation endpoint ---------- */
  function activationUrl() {
    try { if (cfg.activationUrl) return String(cfg.activationUrl).replace(/\/+$/, ''); } catch (e) { console.warn('[Archer] ignored error', e); }
    if (packaged) return DEFAULT_ACTIVATION_URL;
    try { if (global.__ACTIVATION_URL__) return String(global.__ACTIVATION_URL__).replace(/\/+$/, ''); } catch (e) { console.warn('[Archer] ignored error', e); }
    try {
      const q = new URLSearchParams(global.location.search);
      const a = q.get('act');
      if (a) return String(a).replace(/\/+$/, '');
    } catch (e) { console.warn('[Archer] ignored error', e); }
    return DEFAULT_ACTIVATION_URL;
  }

  function isConfigured() {
    const u = activationUrl();
    return /^https?:\/\//.test(u) && !/example\.com/.test(u);
  }

  async function postJSON(url, payload) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 8000) : null;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: ctl ? ctl.signal : undefined
      });
      let data = {};
      try { data = await resp.json(); } catch (e) { console.warn('[Archer] ignored error', e); }
      return data;
    } finally { if (timer) clearTimeout(timer); }
  }

  let state = read(); // { ticket, key, activatedAt, hwid }
  let verified = null; // main-process verified ticket, read-only to renderer

  async function refreshVerify() {
    const ticket = state && state.ticket;
    if (!ticket) { verified = null; return null; }
    if (global.archerLicense && typeof global.archerLicense.verify === 'function') {
      try { verified = await global.archerLicense.verify(ticket); }
      catch (e) { verified = null; console.warn('[Archer] license verification failed', e); }
    } else if (LC) {
      /* Plain HTML build: verify locally with the SAME core the desktop uses.
         Both builds share secret + format, so a desktop-signed ticket verifies
         here and a locally-signed ticket is accepted by the desktop. */
      verified = LC.verifyTicket(ticket);
    } else {
      verified = null;
    }
    if (!verified) { state = null; write(null); }
    return verified;
  }
  refreshVerify();

  function hasBridge(name) {
    return !!(global.archerLicense && typeof global.archerLicense[name] === 'function');
  }

  const RDLicense = {
    isPro() { return !!(verified && verified.tier === 'pro'); },
    isVip() { return !!(verified && verified.vip); },
    tier() { return this.isPro() ? 'pro' : 'free'; },
    key() { return state ? String(state.key || '') : ''; },
    activatedAt() { return state ? state.activatedAt || 0 : 0; },
    onlineVerified() { return !!(state && state.ticket); },
    activationUrl() { return activationUrl(); },
    isConfigured() { return isConfigured(); },

    /* VIP 密码：用共享 core 做 salted SHA-256 摘要比对（明文口令不写入代码）。
       桌面版优先走主进程签发；HTML 版无桥时用同一 core 本地签发，票据双向互认。 */
    async activateVip(raw) {
      const c = normVip(raw);
      if (!c) return { ok: false, reason: 'vipEmpty' };
      if (!LC || !LC.isVipCode(c)) return { ok: false, reason: 'vipInvalid' };
      let ticket;
      if (hasBridge('issue')) {
        try { ticket = await global.archerLicense.issue({ vip: true, vipCode: c }); }
        catch (e) { ticket = null; }
      }
      if (!ticket && LC) {
        /* HTML build (no main process): sign the identical ticket locally. */
        ticket = LC.signTicket({ tier: 'pro', vip: true, key: 'VIP', iat: Date.now(), exp: 0 });
      }
      if (!ticket) return { ok: false, reason: 'vipInvalid' };
      state = { ticket: ticket, key: 'VIP-' + c, vip: true, activatedAt: Date.now(), hwid: hwid() };
      write(state);
      await refreshVerify();
      return verified ? { ok: true, vip: true } : { ok: false, reason: 'vipInvalid' };
    },

    async activate(raw) {
      const k = normKey(raw);
      if (!k) return { ok: false, reason: 'empty' };
      if (!validFormat(k)) return { ok: false, reason: 'invalid' };
      if (!isConfigured()) return { ok: false, reason: 'unconfigured' };

      let data;
      try {
        data = await postJSON(activationUrl() + '/activate', { key: k, hwid: hwid() });
      } catch (e) {
        if (state && state.ticket) {
          await refreshVerify();
          if (verified) return { ok: true, offline: true, cached: true };
        }
        return { ok: false, reason: 'network' };
      }
      if (!data || !data.ok) return { ok: false, reason: (data && data.reason) || 'rejected' };

      let ticket = String(data.ticket || '');
      if (!ticket && hasBridge('issue')) {
        try { ticket = await global.archerLicense.issue({ key: k, serverTime: data.serverTime }); }
        catch (e) { console.warn('[Archer] ticket issue failed', e); }
      }
      if (!ticket) {
        /* Server-aware browser preview (no signed bridge available). */
        state = { key: k, tier: 'pro', activatedAt: Date.now(), hwid: hwid() };
        write(state);
        verified = { tier: 'pro', key: k, vip: false };
        return { ok: true, activationsLeft: data.activationsLeft };
      }
      state = { ticket: ticket, key: k, activatedAt: Date.now(), hwid: hwid() };
      write(state);
      await refreshVerify();
      return verified ? { ok: true, activationsLeft: data.activationsLeft }
                      : { ok: false, reason: 'rejected' };
    },

    async deactivate() {
      const old = state;
      state = null;
      verified = null;
      write(null);
      if (old && old.ticket && isConfigured()) {
        try { await postJSON(activationUrl() + '/deactivate', { key: old.key, hwid: old.hwid || hwid() }); }
        catch (e) { /* best effort */ }
      }
      return true;
    },

    async verifyOnLaunch() {
      await refreshVerify();
      if (!verified || !state) return;
      if (!isConfigured()) return;
      try {
        const data = await postJSON(activationUrl() + '/activate',
          { key: state.key, hwid: state.hwid || hwid() });
        if (!data || !data.ok) {
          state = null; verified = null; write(null);
          return;
        }
        if (data.ticket && data.ticket !== state.ticket) {
          state.ticket = String(data.ticket);
          write(state);
          await refreshVerify();
        }
      } catch (e) { /* offline: keep the cached signed ticket */ }
    },

    /* Ver1.26c: portable ticket — 桌面版与 HTML 版互通的载体。
       导出一段文本，在另一版本导入即可获得同样的 Pro/VIP 状态。 */
    exportTicket() {
      const t = state && state.ticket;
      return t ? 'ARCHER-LICENSE-v1:' + t : '';
    },

    async importTicket(text) {
      const raw = String(text == null ? '' : text).trim();
      if (!raw) return { ok: false, reason: 'empty' };
      const m = raw.match(/^ARCHER-LICENSE-v1:\s*(.+)$/i);
      const t = (m ? m[1] : raw).trim();
      let v = null;
      if (hasBridge('verify')) {
        try { v = await global.archerLicense.verify(t); }
        catch (e) { v = null; }
      }
      if (!v && LC) v = LC.verifyTicket(t);
      if (!v) return { ok: false, reason: 'invalid' };
      state = {
        ticket: t, key: String(v.key || 'VIP'), vip: !!v.vip,
        activatedAt: Date.now(), hwid: hwid()
      };
      if (!write(state)) return { ok: false, reason: 'writeFailed' };
      await refreshVerify();
      return verified ? { ok: true, vip: !!verified.vip } : { ok: false, reason: 'invalid' };
    },

    hasTicket() { return !!(state && state.ticket); },

    /* Payment proof shown to the vendor; it never unlocks Pro by itself. */
    paymentCode() {
      const h = hwid();
      let acc = 0x811c9dc5 >>> 0;
      for (let i = 0; i < h.length; i++) {
        acc ^= h.charCodeAt(i);
        acc = Math.imul(acc, 0x01000193) >>> 0;
      }
      let dev = '';
      for (let j = 0; j < 8; j++) {
        dev += ALPHABET[acc % 32];
        acc = (Math.floor(acc / 32) ^ Math.imul(acc, 7)) >>> 0;
      }
      let stamp = Math.floor(Date.now() / 60000).toString(36).toUpperCase().replace(/[^0-9A-Z]/g, 'X');
      while (stamp.length < 6) stamp = '0' + stamp;
      stamp = stamp.slice(-6);
      const chkBody = dev + stamp.split('').map(function (c) {
        const n = parseInt(c, 36);
        return ALPHABET[isFinite(n) ? n % 32 : 0];
      }).join('');
      return 'ARCHERQIN-' + dev + '-' + stamp + '-' + checksum(chkBody);
    }
  };

  global.RDLicense = RDLicense;
})(window);
