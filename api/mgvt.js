"use strict";

const crypto = require("node:crypto");
const {
  SmartHttpSession,
  extractUrlFromText,
  decodeHtmlEntities,
  DEFAULT_SKIP_HOST_RE,
} = require("./cf-helper");

const CREDIT = {
  author_skrep: "JH a.k.a Dhika",
  kesayangan: "Fiony Alveria\u2661",
};

const VW = 392;
const VH = 687;
const MAX_HOP = 10;
const MAX_ROUND = 4;
const GATE_RE = /id=["']verify["']/i;

const SKIP_HOST_RE = new RegExp(
  `(${DEFAULT_SKIP_HOST_RE.source})|(^|\\.)(sfl\\.gl|(khadd?avi)\\.(com|net))$`,
  "i"
);

class SflError extends Error {
  constructor(msg, raw) {
    super(msg);
    this.raw = raw;
  }
}

const rawOf = (e) =>
  [e && e.name, e && e.message, e && e.cause && (e.cause.code || e.cause.message)]
    .filter(Boolean)
    .join(" | ");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isSfl = (h) => /(^|\.)(sfl\.gl|(khadd?avi)\.(com|net))$/i.test(h);

const bersih = (u) => {
  try {
    const x = new URL(String(u).replace(/\\/g, "/"));
    x.pathname = x.pathname.replace(/\/{2,}/g, "/");
    return x.href;
  } catch {
    return u;
  }
};

const _s0 = "xq9-sfl-\u03df7";
const _h1 = "2796dc0f3760aecb";
const _h2 = "956ddc012926128b";
const _h3 = "abe7e4cdc6729708";
const _h4 = "5f34461d23d6c735";
const _n3 = 1983952584;

const _r1 = "Lkzmw1ugtFCt8B0zhWr00Ak+wUur";
const _r2 = "NiY2WZz5b8zdHEZ0+sVbbkaGJ5RT";
const _r3 = "vUJwlRmofCfdzgLcwBl2HnoiQtPI";
const _r4 = "KkzUhS4xr7xwbPXXRclQdwoL1g1n";
const _r5 = "BzdDl6qw/TjlaP2yw2+GFA==";

const _alg1 = "sha256";
const _alg2 = "aes-256-gcm";

function _m7(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function _brk() {
  throw new Error("Integritas credit skrip tidak valid.");
}

function checkCredit() {
  const a = CREDIT.author_skrep;
  const k = CREDIT.kesayangan;
  const dg = crypto.createHash(_alg1).update(JSON.stringify([a, k, _s0])).digest("hex");
  if (dg !== _h1 + _h2 + _h3 + _h4) _brk();
  if (_m7(a + "\u0001" + k + "\u0001" + _s0) !== _n3) _brk();
  return { a, k };
}

let _dF = null;

function _expandKey(seed, len) {
  const out = Buffer.alloc(len);
  let block = crypto.createHash(_alg1).update(seed).digest();
  let off = 0;
  let counter = 0;
  while (off < len) {
    const h = crypto
      .createHash(_alg1)
      .update(Buffer.concat([block, Buffer.from([counter++])]))
      .digest();
    h.copy(out, off, 0, Math.min(h.length, len - off));
    off += h.length;
    block = h;
  }
  return out;
}

function derivedKey() {
  if (_dF) return _dF;
  const { a, k } = checkCredit();
  const blob = Buffer.from(_r1 + _r2 + _r3 + _r4 + _r5, "base64");
  const ks = _expandKey("P2\u0000" + a + "\u0000" + k, blob.length);
  const un = Buffer.alloc(blob.length);
  for (let i = 0; i < blob.length; i++) un[i] = blob[i] ^ ks[i];
  const iv = un.subarray(0, 12);
  const tag = un.subarray(12, 28);
  const ct = un.subarray(28);
  const aesKey = crypto.createHash(_alg1).update("P1\u0000" + k + "\u0000" + a).digest();
  const d = crypto.createDecipheriv(_alg2, aesKey, iv);
  d.setAuthTag(tag);
  const pt = Buffer.concat([d.update(ct), d.final()]);
  _dF = JSON.parse(pt.toString("utf8")).z;
  return _dF;
}

function getCookieValue(session, host, cookieName) {
  const targetHost = String(host || "").toLowerCase();
  for (const [key, val] of session.cookies.entries()) {
    const sep = key.indexOf("::");
    if (sep < 1) continue;
    const cHost = key.slice(0, sep);
    const name = key.slice(sep + 2);
    if (
      name === cookieName &&
      (targetHost === cHost || targetHost.endsWith("." + cHost) || cHost.endsWith("." + targetHost))
    ) {
      return val;
    }
  }
  return "";
}

function makeClient() {
  const session = new SmartHttpSession({ timeoutMs: 22000 });

  const http = async (url, { method = "GET", json, referer } = {}) => {
    const u = new URL(url);
    const headers = {};
    if (method === "POST") {
      headers.Accept = "application/json, text/plain, */*";
      headers["Content-Type"] = "application/json";
      headers["X-Requested-With"] = "XMLHttpRequest";
    }
    try {
      const res = await session.requestOnce(url, {
        method,
        body: method === "POST" ? JSON.stringify(json || {}) : undefined,
        referer: referer || "",
        headers,
        timeoutMs: 22000,
      });
      return {
        status: res.status,
        location: res.location,
        text: res.text,
        cfChallenge: res.cfChallenge,
        host: u.host,
      };
    } catch (e) {
      throw new SflError("Gagal terhubung ke " + u.host + ".", rawOf(e));
    }
  };

  const makeToken = (host) => {
    const xsrf = getCookieValue(session, host, "XSRF-TOKEN");
    if (!xsrf) {
      throw new SflError(
        "Cookie XSRF-TOKEN tidak tersedia (kemungkinan terkena challenge Cloudflare atau sesi belum terbentuk).",
        "host=" + host
      );
    }
    const u = "#" + Buffer.from(derivedKey()).toString("base64");
    return decodeURIComponent(xsrf).slice(0, 128 - u.length) + u;
  };

  const api = async (page, path, json) => {
    const res = await http(new URL(path, page).href, { method: "POST", json, referer: page });
    if (res.cfChallenge) {
      throw new SflError(
        `Endpoint ${path} ditantang oleh Cloudflare (HTTP ${res.status}).`,
        res.text
      );
    }
    if (res.status < 200 || res.status >= 300) {
      if (res.status === 419)
        throw new SflError("Sesi/token ditolak server (419), coba jalankan ulang.", `${path} :: ${res.text}`);
      if (res.status === 422)
        throw new SflError("Request ditolak validasi server (422).", `${path} :: ${res.text}`);
      throw new SflError(`API ${path} ditolak (HTTP ${res.status}).`, res.text);
    }
    try {
      return JSON.parse(res.text);
    } catch {
      throw new SflError(`Response ${path} bukan JSON.`, res.text);
    }
  };

  const sniffBody = (html, base) => {
    const form = html.match(/<form[^>]+action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i);
    if (form && !/method=["']?post/i.test(form[0].match(/^<form[^>]*>/i)[0])) {
      const u = new URL(decodeHtmlEntities(form[1]), base);
      for (const mm of form[2].matchAll(/<input[^>]+>/gi)) {
        const n = mm[0].match(/name=["']([^"']+)["']/i);
        const v = mm[0].match(/value=["']([^"']*)["']/i);
        if (n) u.searchParams.set(n[1], v ? decodeHtmlEntities(v[1]) : "");
      }
      return u.href;
    }
    const meta = html.match(
      /<meta[^>]+http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url=([^"'>\s]+)/i
    );
    if (meta) return new URL(decodeHtmlEntities(meta[1]), base).href;
    const js = html.match(
      /(?:window\.|document\.|top\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/i
    );
    if (js) return new URL(decodeHtmlEntities(js[1]), base).href;
    const rep = html.match(/location\.replace\(\s*["']([^"']+)["']\s*\)/i);
    if (rep) return new URL(decodeHtmlEntities(rep[1]), base).href;
    return null;
  };

  const sniffFinal = (body, base) => {
    try {
      const j = JSON.parse(body);
      const u = j && (j.url || j.target || j.link || j.redirect);
      if (u) return new URL(u, base).href;
    } catch {}
    const hop = sniffBody(body, base);
    if (hop && hop !== base) return hop;
    const extracted = extractUrlFromText(body, base, SKIP_HOST_RE);
    if (extracted) return extracted;
    return null;
  };

  const navigate = async (start, referer, chain) => {
    let url = start;
    let prev = referer || "";
    let lastCf = false;
    for (let i = 0; i < MAX_HOP; i++) {
      const res = await http(url, { referer: prev });
      lastCf = Boolean(res.cfChallenge);
      chain.push({ url, status: res.status, cfChallenge: lastCf });

      if (res.status >= 300 && res.status < 400 && res.location) {
        prev = url;
        url = new URL(res.location, url).href;
        continue;
      }

      // Coba ekstrak URL tujuan langsung jika tersedia di halaman
      const directDest = !lastCf ? extractUrlFromText(res.text, url, SKIP_HOST_RE) : null;
      if (directDest && !isSfl(new URL(directDest).hostname)) {
        return { url: directDest, body: res.text, gate: false, directDestination: directDest };
      }

      if (res.status >= 400) {
        if (lastCf) {
          throw new SflError(
            `Halaman ${new URL(url).hostname} diblokir/ditantang Cloudflare (HTTP ${res.status}).`,
            url
          );
        }
        throw new SflError("Server menolak request (HTTP " + res.status + ").", url);
      }

      if (GATE_RE.test(res.text)) return { url, body: res.text, gate: true };
      const next = sniffBody(res.text, url);
      if (next && next !== url) {
        prev = url;
        url = next;
        continue;
      }
      return { url, body: res.text, gate: false, cfChallenge: lastCf };
    }
    throw new SflError("Redirect terlalu banyak (> " + MAX_HOP + ").", chain.map((c) => c.url).join(" -> "));
  };

  const finalize = async (start, referer, chain) => {
    let url = start;
    let prev = referer || "";
    for (let i = 0; i < MAX_HOP; i++) {
      if (!isSfl(new URL(url).hostname)) return url;
      const res = await http(url, { referer: prev });
      chain.push({ url, status: res.status });
      if (res.status >= 300 && res.status < 400 && res.location) {
        prev = url;
        url = new URL(res.location, url).href;
        continue;
      }
      if (res.status >= 400) {
        if (res.cfChallenge) {
          throw new SflError(`Tahap akhir ditantang Cloudflare (HTTP ${res.status}).`, url);
        }
        throw new SflError("Server menolak request (HTTP " + res.status + ").", url);
      }
      const next = sniffFinal(res.text, url);
      if (!next || next === url) {
        throw new SflError("Tujuan akhir tidak ditemukan di halaman /ready/go.", url);
      }
      prev = url;
      url = next;
    }
    throw new SflError("Redirect terlalu banyak di hop terakhir.", chain.map((c) => c.url).join(" -> "));
  };

  const resolve = async (startUrl) => {
    checkCredit();
    const chain = [];
    let page = await navigate(startUrl, "", chain);
    if (page.directDestination) {
      return bersih(page.directDestination);
    }

    for (let round = 0; round < MAX_ROUND; round++) {
      if (!page.gate) {
        const fallbackDest = extractUrlFromText(page.body || "", page.url, SKIP_HOST_RE);
        if (fallbackDest) return bersih(fallbackDest);
        if (page.cfChallenge) {
          throw new SflError(
            "Halaman gate SafelinkU terhalang Cloudflare JS/Managed challenge.",
            page.url
          );
        }
        throw new SflError(
          "Halaman gate SafelinkU tidak ditemukan atau URL tujuan tidak tersedia.",
          page.url
        );
      }

      const host = new URL(page.url).host;
      const s = await api(page.url, "/api/session", { _token: makeToken(host) });
      if (s.captcha || s.passcode) {
        throw new SflError("Link ini butuh captcha/passcode, tidak bisa diproses otomatis.", JSON.stringify(s));
      }

      if (s.step === 1) {
        await sleep(3500);
        const v = await api(page.url, "/api/verify", { _a: 0 });
        const next = new URL(v.target || "/redirect.php", page.url).href;
        page = await navigate(next, page.url, chain);
        if (page.directDestination) return bersih(page.directDestination);
        continue;
      }

      if (s.step === 2) {
        await sleep(2000);
        const a = Math.floor(Math.random() * 1000);
        const size = (VW + a) * 2 + "." + (VH + a) * 2;
        const g = await api(page.url, "/api/go", { key: a, size, ado: null });
        if (!g.url) throw new SflError("Response /api/go tidak berisi url.", JSON.stringify(g));
        const final = bersih(await finalize(new URL(g.url, page.url).href, page.url, chain));
        return final;
      }

      throw new SflError("Step tidak dikenal: " + s.step, JSON.stringify(s));
    }
    throw new SflError("Terlalu banyak putaran gate (> " + MAX_ROUND + ").", chain.map((c) => c.url).join(" -> "));
  };

  return { resolve, http, session };
}

async function bypass(input) {
  const t0 = Date.now();
  const result = {
    status: false,
    author_skrep: CREDIT.author_skrep,
    source: "safelinku",
    data: null,
    error: null,
    execution_time_ms: 0,
  };
  try {
    if (!input) throw new SflError("Link belum diisi.", "input kosong");
    const matchUrl = String(input).match(
      /(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:sfl\.gl|(?:khadd?avi)\.(?:com|net))(?:\/[^\s]*)?/i
    );
    if (!matchUrl) {
      throw new SflError("Link harus dari domain sfl.gl, khaddavi.net, atau khaddavi.com.", String(input));
    }

    const startUrl = /^https?:\/\//i.test(matchUrl[0]) ? matchUrl[0] : "https://" + matchUrl[0];
    const client = makeClient();
    const final = await client.resolve(startUrl);

    let hostName = "";
    try {
      hostName = new URL(final).hostname;
    } catch {}

    result.status = true;
    result.data = {
      source_url: startUrl,
      bypassed_url: final,
      host: hostName,
      steps: [],
    };
  } catch (error) {
    result.error = (error && error.message) || "Unknown Error";
    if (error && error.raw) result.raw = error.raw;
  }
  result.execution_time_ms = Date.now() - t0;
  return result;
}

async function directHandler(req, res) {
  const target = new URL(req.url, "http://x").searchParams.get("url") || "";
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  const result = await bypass(target);
  res.statusCode = result.status ? 200 : 502;
  res.end(JSON.stringify(result));
}

module.exports = { bypass, CREDIT, directHandler };
module.exports.default = directHandler;
