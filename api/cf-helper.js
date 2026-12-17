"use strict";

const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MOBILE_UA =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

const IOS_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";

const INTERMEDIATE_HOST_RE =
  /(^|\.)(nolatec\.org|bicosafe\.com|bicolink\.com|bico\.link|bicolink\.net|bclnk\.net|honmia\.com|sfl\.gl|(khadd?avi)\.(com|net))$/i;

const DEFAULT_SKIP_HOST_RE =
  /(^|\.)(w3\.org|google\.com|googleapis\.com|gstatic\.com|cloudflare\.com|cloudflareinsights\.com|jsdelivr\.net|unpkg\.com|bootstrapcdn\.com|fontawesome\.com|jquery\.com|googletagmanager\.com|google-analytics\.com|doubleclick\.net|sentry\.io|facebook\.com|twitter\.com|x\.com|youtube\.com|youtu\.be|instagram\.com|tiktok\.com|discord\.com|discord\.gg|nolatec\.org)$/i;

function isCloudflareChallenge(status, html = "", headers = null) {
  const body = String(html || "");
  const serverHdr = headers && typeof headers.get === "function" ? String(headers.get("server") || "") : "";
  const cfMitigated = headers && typeof headers.get === "function" ? String(headers.get("cf-mitigated") || "") : "";

  if (cfMitigated && /challenge|managed|interactive|js_challenge|block/i.test(cfMitigated)) {
    return true;
  }
  if (
    [403, 429, 503].includes(Number(status)) &&
    (/cf-browser-verification|challenge-platform|__cf_chl_|just a moment\.\.\.|checking your browser|enable javascript and cookies|ray id|attention required/i.test(
      body
    ) ||
      /cloudflare/i.test(serverHdr))
  ) {
    return true;
  }
  if (
    /\/cdn-cgi\/challenge-platform\/|__cf_chl_jschl_tk__|cf_chl_opt\s*=|just a moment\.\.\.<\/title>/i.test(
      body
    )
  ) {
    return true;
  }
  return false;
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const cp = parseInt(h, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _;
    })
    .replace(/&#(\d+);/g, (_, d) => {
      const cp = parseInt(d, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _;
    })
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function tryDecodeBase64Url(raw) {
  const cleaned = String(raw || "").trim();
  if (!cleaned || cleaned.length < 6) return "";
  try {
    let norm = cleaned.replace(/-/g, "+").replace(/_/g, "/");
    while (norm.length % 4) norm += "=";
    const decoded = Buffer.from(norm, "base64").toString("utf8").trim();
    if (/^https?:\/\//i.test(decoded)) return decoded;
    if (/^\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+$/.test(decoded) && decoded.length > 2) {
      return decoded;
    }
  } catch {}
  return "";
}

function isNoiseAsset(u) {
  const path = (u.pathname || "").toLowerCase();
  if (
    path.includes("/cdn-cgi/") ||
    path.includes("/beacon.min.js") ||
    /\.(?:css|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|eot|map|mp4|webm|mp3)(?:$|[?#])/i.test(
      path
    )
  ) {
    return true;
  }
  return false;
}

function extractUrlFromText(text, baseUrl, skipHostRe = DEFAULT_SKIP_HOST_RE, opts = {}) {
  if (!text) return null;
  const allowIntermediate = Boolean(opts && opts.allowIntermediate);
  const unescaped = decodeHtmlEntities(
    String(text)
      .replace(/\\u002[fF]/g, "/")
      .replace(/\\u003[dD]/g, "=")
      .replace(/\\u0026/g, "&")
      .replace(/\\\//g, "/")
  );

  let baseHost = "";
  try {
    baseHost = new URL(baseUrl).hostname.toLowerCase();
  } catch {}

  const candidates = [];

  // 1. Query param destination patterns inside links
  for (const m of unescaped.matchAll(
    /[?&](?:url|link|dest|destination|target|redirect|r|u|to|goto|out|next)=([^&"'<>\s]+)/gi
  )) {
    try {
      const dec = decodeURIComponent(m[1]);
      if (/^https?:\/\//i.test(dec)) candidates.push(dec);
      else {
        const b64 = tryDecodeBase64Url(dec);
        if (b64) candidates.push(b64);
      }
    } catch {}
  }

  // 2. JS redirect / assignment / button href / data attributes / window.open / fetch/xhr endpoints
  const directPatterns = [
    /(?:window\.location(?:\.href)?|location\.href|location\.assign|location\.replace|top\.location(?:\.href)?|self\.location(?:\.href)?)\s*(?:=|\()\s*["'`]([^"'`\s]+)["'`]/gi,
    /window\.open\s*\(\s*["'`]([^"'`\s]+)["'`]/gi,
    /(?:var|let|const)\s+(?:dest|destination|target|targetUrl|bypassUrl|finalUrl|redirectUrl|unlockUrl|link|url|nextUrl|goUrl)\w*\s*[:=]\s*["'`]([^"'`\s]+)["'`]/gi,
    /["'`](?:dest|destination|target|target_url|bypass_url|final_url|redirect_url|redirect|url|link)["'`]\s*[:=]\s*["'`]([^"'`\s]+)["'`]/gi,
    /data-(?:url|link|href|target|dest|destination|redirect)=["'`]([^"'`\s]+)["'`]/gi,
    /<a[^>]+(?:id|class)=["'][^"']*(?:get-?link|unlock|continue|proceed|destination|target|redirect|go-?link|btn-link|next|skip)[^"']*["'][^>]*href=["'`]([^"'`\s]+)["'`]/gi,
    /<a[^>]+href=["'`]([^"'`\s]+)["'`][^>]*(?:id|class)=["'][^"']*(?:get-?link|unlock|continue|proceed|destination|target|redirect|go-?link|btn-link|next|skip)/gi,
  ];

  for (const re of directPatterns) {
    for (const m of unescaped.matchAll(re)) {
      if (m[1]) candidates.push(m[1].trim());
    }
  }

  // 3. Base64 atob(...) or long base64 strings
  for (const m of unescaped.matchAll(/atob\s*\(\s*["'`]([A-Za-z0-9+/=_-]{8,})["'`]\s*\)/gi)) {
    const dec = tryDecodeBase64Url(m[1]);
    if (dec) candidates.push(dec);
  }

  // 4. All http(s) URLs in body
  for (const m of unescaped.matchAll(/https?:\/\/[^\s"'<>\\)\]}]+/gi)) {
    candidates.push(m[0].replace(/[,;'"`\])}>]+$/, ""));
  }

  for (const raw of candidates) {
    if (!raw || raw.startsWith("#") || /^javascript:/i.test(raw) || /^mailto:/i.test(raw)) {
      continue;
    }
    try {
      const resolved = new URL(raw, baseUrl);
      if (!/^https?:$/i.test(resolved.protocol)) continue;
      const h = resolved.hostname.toLowerCase();
      if (!h) continue;
      if (skipHostRe && skipHostRe.test(h)) continue;
      if (!allowIntermediate && INTERMEDIATE_HOST_RE.test(h)) continue;
      if (isNoiseAsset(resolved)) continue;
      if (baseUrl && resolved.href === baseUrl) continue;
      if (baseHost && h === baseHost && (!resolved.pathname || resolved.pathname === "/")) {
        continue;
      }
      return resolved.href;
    } catch {}
  }

  return null;
}

class SmartHttpSession {
  constructor(options = {}) {
    this.cookies = new Map();
    this.ua = options.userAgent || DESKTOP_UA;
    this.timeoutMs = options.timeoutMs || 20000;
  }

  storeCookies(res, urlStr) {
    let host = "";
    try {
      host = new URL(urlStr).hostname.toLowerCase();
    } catch {
      return;
    }
    const rawList =
      res && res.headers && typeof res.headers.getSetCookie === "function"
        ? res.headers.getSetCookie()
        : res && res.headers && typeof res.headers.get === "function" && res.headers.get("set-cookie")
          ? [res.headers.get("set-cookie")]
          : [];

    for (const c of rawList) {
      if (!c) continue;
      const parts = String(c).split(";").map((s) => s.trim());
      const [pair] = parts;
      const eq = pair.indexOf("=");
      if (eq < 1) continue;
      const name = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim();
      const expired =
        /max-age\s*=\s*0/i.test(c) || /expires\s*=\s*thu,\s*01\s+jan\s+1970/i.test(c);
      const domainMatch = c.match(/domain\s*=\s*\.?([^;]+)/i);
      const cookieHost = domainMatch ? domainMatch[1].trim().toLowerCase() : host;
      const key = `${cookieHost}::${name}`;
      if (expired) this.cookies.delete(key);
      else this.cookies.set(key, val);
    }
  }

  getCookieHeader(urlStr) {
    let host = "";
    try {
      host = new URL(urlStr).hostname.toLowerCase();
    } catch {
      return "";
    }
    const pairs = [];
    for (const [key, val] of this.cookies.entries()) {
      const sep = key.indexOf("::");
      if (sep < 1) continue;
      const cHost = key.slice(0, sep);
      const name = key.slice(sep + 2);
      if (host === cHost || host.endsWith("." + cHost) || cHost.endsWith("." + host)) {
        pairs.push(`${name}=${val}`);
      }
    }
    return pairs.join("; ");
  }

  buildBrowserHeaders(urlStr, { method = "GET", referer = "", extra = {}, uaOverride = "" } = {}) {
    const u = new URL(urlStr);
    const activeUa = uaOverride || this.ua;
    const isMobile = /android|iphone|mobile/i.test(activeUa);
    const headers = {
      "User-Agent": activeUa,
      "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
      "Cache-Control": "no-cache",
      Pragma: "no-cache",
      "Upgrade-Insecure-Requests": "1",
      "Sec-Fetch-Dest": method === "POST" ? "empty" : "document",
      "Sec-Fetch-Mode": method === "POST" ? "cors" : "navigate",
      "Sec-Fetch-Site": referer ? "same-origin" : "none",
      "Sec-Fetch-User": method === "POST" ? undefined : "?1",
      "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
      "sec-ch-ua-mobile": isMobile ? "?1" : "?0",
      "sec-ch-ua-platform": isMobile ? '"Android"' : '"Windows"',
      ...extra,
    };

    if (method === "GET" && !headers.Accept) {
      headers.Accept =
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8";
    }
    if (referer) {
      headers.Referer = referer;
      if (!headers.Origin) {
        try {
          headers.Origin = new URL(referer).origin;
        } catch {}
      }
    }
    if (method === "POST" && !headers.Origin) {
      headers.Origin = u.origin;
    }

    const ck = this.getCookieHeader(urlStr);
    if (ck) headers.Cookie = ck;

    for (const k of Object.keys(headers)) {
      if (headers[k] === undefined) delete headers[k];
    }
    return headers;
  }

  async requestOnce(urlStr, opts = {}) {
    const method = opts.method || "GET";
    const headers = this.buildBrowserHeaders(urlStr, {
      method,
      referer: opts.referer || "",
      extra: opts.headers || {},
      uaOverride: opts.uaOverride || "",
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs || this.timeoutMs);

    try {
      const res = await fetch(urlStr, {
        method,
        headers,
        body: opts.body,
        redirect: "manual",
        signal: controller.signal,
      });
      this.storeCookies(res, urlStr);
      const text = await res.text();
      return {
        status: res.status,
        url: urlStr,
        location: res.headers.get("location") || "",
        headers: res.headers,
        text,
        cfChallenge: isCloudflareChallenge(res.status, text, res.headers),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async follow(startUrl, opts = {}) {
    const maxHops = opts.maxHops || 12;
    let cur = startUrl;
    let prevReferer = opts.referer || "";
    const hops = [];

    for (let i = 0; i < maxHops; i++) {
      let resp = await this.requestOnce(cur, {
        method: i === 0 && opts.method ? opts.method : "GET",
        body: i === 0 ? opts.body : undefined,
        referer: prevReferer,
        headers: opts.headers,
        timeoutMs: opts.timeoutMs,
      });

      if (resp.cfChallenge && i === 0) {
        await new Promise((r) => setTimeout(r, 600));
        const altUa = this.ua === DESKTOP_UA ? MOBILE_UA : DESKTOP_UA;
        const retryResp = await this.requestOnce(cur, {
          method: i === 0 && opts.method ? opts.method : "GET",
          body: i === 0 ? opts.body : undefined,
          referer: prevReferer,
          headers: opts.headers,
          uaOverride: altUa,
          timeoutMs: opts.timeoutMs,
        });
        if (!retryResp.cfChallenge || retryResp.status < resp.status) {
          this.ua = altUa;
          resp = retryResp;
        }
      }

      hops.push({ url: cur, status: resp.status, cfChallenge: resp.cfChallenge });

      if ([301, 302, 303, 307, 308].includes(resp.status) && resp.location) {
        const nextUrl = new URL(resp.location, cur).href;
        prevReferer = cur;
        cur = nextUrl;
        continue;
      }

      const metaMatch =
        resp.text &&
        resp.text.match(
          /<meta[^>]+http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url=([^"'>\s]+)/i
        );
      if (metaMatch && metaMatch[1] && !resp.cfChallenge) {
        const metaUrl = new URL(decodeHtmlEntities(metaMatch[1]), cur).href;
        if (metaUrl !== cur) {
          prevReferer = cur;
          cur = metaUrl;
          continue;
        }
      }

      return { ...resp, hops };
    }

    throw new Error(`Terlalu banyak redirect (${maxHops} hop).`);
  }
}

module.exports = {
  DESKTOP_UA,
  MOBILE_UA,
  IOS_UA,
  INTERMEDIATE_HOST_RE,
  DEFAULT_SKIP_HOST_RE,
  isCloudflareChallenge,
  decodeHtmlEntities,
  tryDecodeBase64Url,
  extractUrlFromText,
  SmartHttpSession,
};
