"use strict";

const {
  SmartHttpSession,
  extractUrlFromText,
  tryDecodeBase64Url,
  DEFAULT_SKIP_HOST_RE,
} = require("./cf-helper");

const SOCIAL_HOST_RE =
  /(^|\.)(rekonise\.com|sub2unlock\.(com|net)|ytsubme\.com|sub4unlock\.(io|com|co|net|org|me)|unlocknow\.net|sub2get\.com|subfinal\.com|mboost\.me|social-unlock\.com|socialwolvez\.com|paster\.(so|gg)|cuty\.io|adfoc\.us|mendationforc\.info)$/i;

const SKIP_HOST_RE = new RegExp(
  `(${DEFAULT_SKIP_HOST_RE.source})|(^|\\.)(rekonise\\.com|sub2unlock\\.(com|net)|ytsubme\\.com|sub4unlock\\.(io|com|co|net|org|me)|unlocknow\\.net|sub2get\\.com|subfinal\\.com|mboost\\.me|social-unlock\\.com|socialwolvez\\.com|paster\\.(so|gg)|cuty\\.io|adfoc\\.us|mendationforc\\.info)$`,
  "i"
);

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function isExternalDest(urlStr, sourceUrl) {
  try {
    const u = new URL(urlStr);
    if (!/^https?:$/i.test(u.protocol)) return false;
    const h = u.hostname.toLowerCase();
    if (SKIP_HOST_RE.test(h)) return false;
    if (sourceUrl && u.href === sourceUrl) return false;
    return true;
  } catch {
    return false;
  }
}

async function bypassRekonise(parsedUrl, trace) {
  const s = new SmartHttpSession({ timeoutMs: 18000 });
  const path = parsedUrl.pathname;

  // Langkah 1: Coba endpoint API Rekonise
  try {
    const r = await s.follow(`https://api.rekonise.com/social-unlocks${path}`, {
      headers: { Accept: "application/json, text/plain, */*" },
      timeoutMs: 15000,
    });
    trace.push(`rekonise api -> ${r.status}`);
    let data = null;
    try {
      data = JSON.parse(r.text);
    } catch {}

    if (data && data.url && isExternalDest(data.url, parsedUrl.href)) {
      return data.url;
    }

    const ut = data && data.unlock_token;
    if (ut) {
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        await delay(3500);
        const uRes = await s.requestOnce(
          `https://api.rekonise.com/social-unlocks${path}/unlock?token=${encodeURIComponent(ut)}`,
          {
            method: "GET",
            referer: parsedUrl.href,
            headers: { Accept: "application/json, text/plain, */*" },
            timeoutMs: 12000,
          }
        );
        trace.push(`rekonise unlock poll -> ${uRes.status}`);
        if (uRes.status === 200) {
          try {
            const d2 = JSON.parse(uRes.text);
            if (d2 && d2.url && isExternalDest(d2.url, parsedUrl.href)) return d2.url;
          } catch {}
          const polledDest = extractUrlFromText(uRes.text, parsedUrl.href, SKIP_HOST_RE);
          if (polledDest) return polledDest;
        }
      }
    }

    const apiDest = extractUrlFromText(r.text, parsedUrl.href, SKIP_HOST_RE);
    if (apiDest) return apiDest;
  } catch {}

  // Langkah 2: Fallback ambil halaman Rekonise langsung via HTTP native + CF helper
  const pageRes = await s.follow(parsedUrl.href, { maxHops: 8 });
  trace.push(`rekonise page -> ${pageRes.status}`);
  if (pageRes.url && isExternalDest(pageRes.url, parsedUrl.href)) return pageRes.url;

  const pageDest = extractUrlFromText(pageRes.text, pageRes.url || parsedUrl.href, SKIP_HOST_RE);
  if (pageDest) return pageDest;

  if (pageRes.cfChallenge) {
    throw new Error(`rekonise: terhalang tantangan keamanan Cloudflare (HTTP ${pageRes.status}).`);
  }
  throw new Error("rekonise: gagal mendapatkan URL tujuan.");
}

async function bypassSub2UnlockCom(parsedUrl, trace) {
  const vid = parsedUrl.pathname.replace(/^\/+|\/+$/g, "").split("/").pop() || "";
  const s = new SmartHttpSession({ timeoutMs: 18000 });

  const mainRes = await s.follow(parsedUrl.href, { maxHops: 8 });
  trace.push(`sub2unlock.com page -> ${mainRes.status}`);
  if (mainRes.url && isExternalDest(mainRes.url, parsedUrl.href)) return mainRes.url;

  const fromMain = extractUrlFromText(mainRes.text, mainRes.url || parsedUrl.href, SKIP_HOST_RE);
  if (fromMain) return fromMain;

  if (vid) {
    const r = await s.follow(`https://sub2unlock.com/link/unlock/${encodeURIComponent(vid)}`, {
      referer: parsedUrl.href,
      maxHops: 8,
    });
    trace.push(`sub2unlock.com unlock -> ${r.status}`);
    if (r.url && isExternalDest(r.url, parsedUrl.href)) return r.url;

    const m =
      r.text.match(/<a[^>]+id=["']link["'][^>]+href=["']([^"']+)["']/i) ||
      r.text.match(/href=["'](https?:\/\/[^"']+)["'][^>]*id=["']link["']/i);
    if (m && m[1] && isExternalDest(m[1], parsedUrl.href)) return m[1];

    const fromUnlock = extractUrlFromText(r.text, r.url || parsedUrl.href, SKIP_HOST_RE);
    if (fromUnlock) return fromUnlock;
  }

  if (mainRes.cfChallenge) {
    throw new Error(`sub2unlock.com: terhalang tantangan keamanan Cloudflare (HTTP ${mainRes.status}).`);
  }
  throw new Error("sub2unlock.com: URL tujuan tidak ditemukan.");
}

async function bypassSub2UnlockNet(parsedUrl, trace) {
  const s = new SmartHttpSession({ timeoutMs: 18000 });
  const r = await s.follow(parsedUrl.href, { maxHops: 8 });
  trace.push(`sub2unlock.net get -> ${r.status}`);
  if (r.url && isExternalDest(r.url, parsedUrl.href)) return r.url;

  const pats = [
    /attr\(["']href["'],\s*["'](https?:\/\/[^"']+)["']/i,
    /id=["']theLinkID["'][^>]*>([^<]+)</i,
    /id=["']theGetLink["'][^>]*href=["']([^"']+)["']/i,
    /href=["']([^"']+)["'][^>]*id=["']theGetLink["']/i,
  ];
  for (const pat of pats) {
    const m = r.text.match(pat);
    if (m && String(m[1]).trim() && isExternalDest(String(m[1]).trim(), parsedUrl.href)) {
      return String(m[1]).trim();
    }
  }

  const dest = extractUrlFromText(r.text, r.url || parsedUrl.href, SKIP_HOST_RE);
  if (dest) return dest;

  if (r.cfChallenge) {
    throw new Error(`sub2unlock.net: terhalang tantangan keamanan Cloudflare (HTTP ${r.status}).`);
  }
  throw new Error("sub2unlock.net: URL tujuan tidak ditemukan.");
}

async function bypassYtSubMe(parsedUrl, trace) {
  const s = new SmartHttpSession({ timeoutMs: 18000 });
  const r = await s.follow(parsedUrl.href, { maxHops: 8 });
  trace.push(`ytsubme get -> ${r.status}`);
  if (r.url && isExternalDest(r.url, parsedUrl.href)) return r.url;

  const m =
    r.text.match(/<a[^>]+id=["']link["'][^>]+href=["']([^"']+)["']/i) ||
    r.text.match(/href=["'](https?:\/\/[^"']+)["'][^>]*id=["']link["']/i);
  if (m && m[1] && isExternalDest(m[1], parsedUrl.href)) return m[1];

  const dest = extractUrlFromText(r.text, r.url || parsedUrl.href, SKIP_HOST_RE);
  if (dest) return dest;

  if (r.cfChallenge) {
    throw new Error(`ytsubme: terhalang tantangan keamanan Cloudflare (HTTP ${r.status}).`);
  }
  throw new Error("ytsubme: URL tujuan tidak ditemukan.");
}

async function bypassSub4Unlock(parsedUrl, trace) {
  const s = new SmartHttpSession({ timeoutMs: 20000 });
  const r = await s.follow(parsedUrl.href, { maxHops: 8 });
  trace.push(`sub4unlock get -> ${r.status}`);
  const html = r.text || "";

  if (r.url && isExternalDest(r.url, parsedUrl.href)) {
    return r.url;
  }

  const extracted = extractUrlFromText(html, r.url || parsedUrl.href, SKIP_HOST_RE);
  if (extracted) return extracted;

  for (const m of html.matchAll(/atob\s*\(\s*["']([A-Za-z0-9+/=_-]{8,})["']\s*\)/g)) {
    const dec = tryDecodeBase64Url(m[1]);
    if (dec && isExternalDest(dec, parsedUrl.href)) return dec;
  }

  const slug = parsedUrl.pathname.replace(/^\/+|\/+$/g, "").split("/").pop() || "";
  if (slug) {
    for (const ep of ["/unlock", "/api/unlock", "/get-link", "/go"]) {
      try {
        const resPost = await s.requestOnce(`https://${parsedUrl.hostname}${ep}`, {
          method: "POST",
          referer: parsedUrl.href,
          headers: {
            Accept: "application/json, text/plain, */*",
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
          },
          body: JSON.stringify({ slug, id: slug, code: slug }),
          timeoutMs: 12000,
        });
        const fromJson = extractUrlFromText(resPost.text, parsedUrl.href, SKIP_HOST_RE);
        if (fromJson) return fromJson;
      } catch {}
    }
  }

  if (r.cfChallenge) {
    throw new Error(
      `sub4unlock: halaman dilindungi tantangan keamanan Cloudflare (HTTP ${r.status}).`
    );
  }
  throw new Error(
    "sub4unlock: URL tujuan tidak ditemukan pada respons HTTP native (mungkin butuh interaksi/captcha di browser)."
  );
}

async function bypassGenericSocial(parsedUrl, trace) {
  const host = parsedUrl.hostname.toLowerCase();
  const s = new SmartHttpSession({ timeoutMs: 20000 });
  const r = await s.follow(parsedUrl.href, { maxHops: 8 });
  trace.push(`generic ${host} -> ${r.status}`);
  const html = r.text || "";

  if (r.url && isExternalDest(r.url, parsedUrl.href)) {
    return r.url;
  }

  const extracted = extractUrlFromText(html, r.url || parsedUrl.href, SKIP_HOST_RE);
  if (extracted) return extracted;

  for (const m of html.matchAll(/atob\(["']([A-Za-z0-9+/=_-]{8,})["']\)/g)) {
    const dec = tryDecodeBase64Url(m[1]);
    if (dec && isExternalDest(dec, parsedUrl.href)) return dec;
  }

  const slug = parsedUrl.pathname.replace(/^\/+|\/+$/g, "");
  for (const ep of ["/api/link", "/api/unlock", "/api/get", "/unlock", "/get-link"]) {
    try {
      const r2 = await s.requestOnce(`https://${host}${ep}`, {
        method: "POST",
        referer: parsedUrl.href,
        headers: {
          Accept: "application/json, text/plain, */*",
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({ id: slug, slug }),
        timeoutMs: 12000,
      });
      const fromApi = extractUrlFromText(r2.text, parsedUrl.href, SKIP_HOST_RE);
      if (fromApi) return fromApi;
    } catch {}
  }

  if (r.cfChallenge) {
    throw new Error(`${host}: terhalang tantangan keamanan Cloudflare (HTTP ${r.status}).`);
  }
  throw new Error(`${host}: URL tujuan tidak ditemukan pada respons HTTP native.`);
}

async function bypassSocial(inputUrl) {
  const t0 = Date.now();
  const trace = [];
  const result = {
    status: false,
    source: "social-unlock",
    data: null,
    error: null,
    execution_time_ms: 0,
  };

  try {
    const normalized = /^https?:\/\//i.test(String(inputUrl || "").trim())
      ? String(inputUrl || "").trim()
      : "https://" + String(inputUrl || "").trim();

    let parsed;
    try {
      parsed = new URL(normalized);
    } catch {
      throw new Error("URL Social Unlock tidak valid.");
    }

    const host = parsed.hostname.toLowerCase();
    if (!SOCIAL_HOST_RE.test(host)) {
      throw new Error(`Host ${host} bukan domain Social Unlock yang didukung.`);
    }

    let bypassedUrl = null;
    if (host === "rekonise.com" || host.endsWith(".rekonise.com")) {
      bypassedUrl = await bypassRekonise(parsed, trace);
    } else if (host === "sub2unlock.com" || host === "www.sub2unlock.com") {
      bypassedUrl = await bypassSub2UnlockCom(parsed, trace);
    } else if (host === "sub2unlock.net" || host === "www.sub2unlock.net") {
      bypassedUrl = await bypassSub2UnlockNet(parsed, trace);
    } else if (host === "ytsubme.com" || host.endsWith(".ytsubme.com")) {
      bypassedUrl = await bypassYtSubMe(parsed, trace);
    } else if (/\.(sub4unlock\.(io|com|co|net|org|me))$/.test("." + host)) {
      bypassedUrl = await bypassSub4Unlock(parsed, trace);
    } else {
      bypassedUrl = await bypassGenericSocial(parsed, trace);
    }

    let destHost = "";
    try {
      destHost = new URL(bypassedUrl).hostname;
    } catch {}

    result.status = true;
    result.data = {
      source_url: parsed.href,
      bypassed_url: bypassedUrl,
      host: destHost,
      steps: trace,
    };
  } catch (err) {
    result.error = (err && err.message) || "Gagal memproses bypass Social Unlock.";
  }

  result.execution_time_ms = Date.now() - t0;
  return result;
}

async function directHandler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  const rawUrl = (req && req.url) || "/";
  const target = new URL(rawUrl, "http://localhost").searchParams.get("url") || "";
  const out = await bypassSocial(target);
  res.statusCode = out.status ? 200 : 502;
  res.end(JSON.stringify(out));
}

module.exports = { bypass: bypassSocial, bypassSocial, directHandler };
module.exports.default = directHandler;
module.exports.handler = directHandler;
