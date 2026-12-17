"use strict";

const {
  SmartHttpSession,
  extractUrlFromText,
  DEFAULT_SKIP_HOST_RE,
} = require("./cf-helper");

const LV_HOST_RE =
  /(^|\.)(linkvertise\.(com|net|download)|link-to\.net|file-link\.net|direct-link\.net)$/i;

const SKIP_HOST_RE = new RegExp(
  `(${DEFAULT_SKIP_HOST_RE.source})|(^|\\.)(linkvertise\\.(com|net|download)|link-to\\.net|file-link\\.net|direct-link\\.net|publisher\\.linkvertise\\.com)$`,
  "i"
);

function parseLinkvertiseUrl(rawUrl) {
  const normalized = /^https?:\/\//i.test(String(rawUrl || "").trim())
    ? String(rawUrl || "").trim()
    : "https://" + String(rawUrl || "").trim();
  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error("URL Linkvertise tidak valid.");
  }
  if (!LV_HOST_RE.test(parsed.hostname)) {
    throw new Error(`Host ${parsed.hostname} bukan domain Linkvertise yang didukung.`);
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  if (!cleanPath || cleanPath === "/") {
    throw new Error("Path/slug Linkvertise tidak ditemukan pada URL.");
  }

  // Extract base64 encoded payload if present in query or path
  let embeddedB64Url = "";
  const rParam = parsed.searchParams.get("r") || parsed.searchParams.get("url") || "";
  if (rParam) {
    try {
      const dec = Buffer.from(rParam, "base64").toString("utf8").trim();
      if (/^https?:\/\//i.test(dec)) embeddedB64Url = dec;
    } catch {}
  }

  return {
    startUrl: parsed.href,
    host: parsed.hostname.toLowerCase(),
    pathname: cleanPath,
    embeddedB64Url,
  };
}

function findTargetInObject(obj) {
  if (!obj || typeof obj !== "object") return "";
  const directKeys = ["target", "url", "destination", "redirect", "link", "final_url"];
  for (const k of directKeys) {
    if (typeof obj[k] === "string" && /^https?:\/\//i.test(obj[k].trim())) {
      return obj[k].trim();
    }
  }
  if (obj.data && typeof obj.data === "object") {
    const nested = findTargetInObject(obj.data);
    if (nested) return nested;
  }
  return "";
}

async function bypassLinkvertise(inputUrl) {
  const t0 = Date.now();
  const steps = [];
  const result = {
    status: false,
    source: "linkvertise",
    data: null,
    error: null,
    execution_time_ms: 0,
  };

  try {
    const info = parseLinkvertiseUrl(inputUrl);

    if (info.embeddedB64Url) {
      let destHost = "";
      try {
        destHost = new URL(info.embeddedB64Url).hostname;
      } catch {}
      steps.push(`decoded embedded target -> ${destHost || info.embeddedB64Url}`);
      result.status = true;
      result.data = {
        source_url: info.startUrl,
        bypassed_url: info.embeddedB64Url,
        host: destHost,
        steps,
      };
      result.execution_time_ms = Date.now() - t0;
      return result;
    }

    const session = new SmartHttpSession({ timeoutMs: 18000 });
    const baseApi = "https://publisher.linkvertise.com/api/v1/redirect/link";

    // Kunjungi halaman awal Linkvertise terlebih dahulu untuk cookies & header natural
    let pageCf = false;
    try {
      const pageRes = await session.follow(info.startUrl, { maxHops: 6 });
      steps.push(`page ${info.host} -> ${pageRes.status}`);
      pageCf = pageRes.cfChallenge;
      if (pageRes.url && pageRes.url !== info.startUrl) {
        const fHost = new URL(pageRes.url).hostname.toLowerCase();
        if (!SKIP_HOST_RE.test(fHost)) {
          result.status = true;
          result.data = {
            source_url: info.startUrl,
            bypassed_url: pageRes.url,
            host: fHost,
            steps,
          };
          result.execution_time_ms = Date.now() - t0;
          return result;
        }
      }
      const fromPage = extractUrlFromText(pageRes.text, pageRes.url || info.startUrl, SKIP_HOST_RE);
      if (fromPage) {
        let destHost = "";
        try {
          destHost = new URL(fromPage).hostname;
        } catch {}
        steps.push(`extracted from page -> ${destHost || fromPage}`);
        result.status = true;
        result.data = {
          source_url: info.startUrl,
          bypassed_url: fromPage,
          host: destHost,
          steps,
        };
        result.execution_time_ms = Date.now() - t0;
        return result;
      }
    } catch {}

    // Preflight endpoint impression/captcha/click
    const prePaths = [
      `${baseApi}${info.pathname}/captcha`,
      `${baseApi}${info.pathname}/countdown_impression?trafficOrigin=network`,
      `${baseApi}${info.pathname}/todo_impression?mobile=true&trafficOrigin=network`,
      `${baseApi}${info.pathname}/click?trafficOrigin=network`,
    ];
    await Promise.allSettled(
      prePaths.map((u) =>
        session.requestOnce(u, {
          method: "GET",
          referer: info.startUrl,
          headers: { Accept: "application/json, text/plain, */*" },
          timeoutMs: 10000,
        })
      )
    );

    const staticRes = await session.requestOnce(`${baseApi}/static${info.pathname}`, {
      method: "GET",
      referer: info.startUrl,
      headers: { Accept: "application/json, text/plain, */*" },
      timeoutMs: 15000,
    });
    steps.push(`static -> ${staticRes.status}`);

    let staticJson = null;
    try {
      staticJson = JSON.parse(staticRes.text);
    } catch {}

    const linkId =
      staticJson &&
      staticJson.data &&
      staticJson.data.link &&
      staticJson.data.link.id;

    if (!linkId) {
      if (staticRes.cfChallenge || pageCf) {
        throw new Error(
          `Terhalang tantangan keamanan Cloudflare pada Linkvertise (HTTP ${staticRes.status}).`
        );
      }
      throw new Error(
        `Gagal mengambil link_id dari endpoint static Linkvertise (HTTP ${staticRes.status}).`
      );
    }

    const payloadObj = {
      timestamp: Date.now(),
      random: String(Math.floor(1000000 + Math.random() * 8999999)),
      link_id: linkId,
    };
    const encodedSerial = Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64");

    let bypassedUrl = "";
    const getTargetRes = await session.requestOnce(
      `${baseApi}${info.pathname}/target?serial=${encodeURIComponent(encodedSerial)}`,
      {
        method: "GET",
        referer: info.startUrl,
        headers: { Accept: "application/json, text/plain, */*" },
        timeoutMs: 15000,
      }
    );
    steps.push(`target GET -> ${getTargetRes.status}`);

    try {
      bypassedUrl = findTargetInObject(JSON.parse(getTargetRes.text));
    } catch {}

    if (!bypassedUrl) {
      const postTargetRes = await session.requestOnce(`${baseApi}${info.pathname}/target`, {
        method: "POST",
        referer: info.startUrl,
        headers: {
          Accept: "application/json, text/plain, */*",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ serial: encodedSerial }),
        timeoutMs: 15000,
      });
      steps.push(`target POST -> ${postTargetRes.status}`);

      try {
        bypassedUrl = findTargetInObject(JSON.parse(postTargetRes.text));
      } catch {}

      if (!bypassedUrl) {
        bypassedUrl =
          extractUrlFromText(postTargetRes.text, info.startUrl, SKIP_HOST_RE) ||
          extractUrlFromText(getTargetRes.text, info.startUrl, SKIP_HOST_RE) ||
          "";
      }
    }

    if (!bypassedUrl) {
      if (getTargetRes.cfChallenge) {
        throw new Error("Endpoint /target Linkvertise diblokir/ditantang oleh Cloudflare.");
      }
      throw new Error("URL tujuan tidak ditemukan pada respons /target Linkvertise.");
    }

    let destHost = "";
    try {
      destHost = new URL(bypassedUrl).hostname;
    } catch {}

    result.status = true;
    result.data = {
      source_url: info.startUrl,
      bypassed_url: bypassedUrl,
      host: destHost,
      steps,
    };
  } catch (err) {
    result.error = (err && err.message) || "Gagal memproses bypass Linkvertise.";
  }

  result.execution_time_ms = Date.now() - t0;
  return result;
}

async function directHandler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  const rawUrl = (req && req.url) || "/";
  const target = new URL(rawUrl, "http://localhost").searchParams.get("url") || "";
  const out = await bypassLinkvertise(target);
  res.statusCode = out.status ? 200 : 502;
  res.end(JSON.stringify(out));
}

module.exports = { bypass: bypassLinkvertise, bypassLinkvertise, directHandler };
module.exports.default = directHandler;
module.exports.handler = directHandler;
