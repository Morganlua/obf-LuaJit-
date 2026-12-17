"use strict";

const {
  SmartHttpSession,
  extractUrlFromText,
  DEFAULT_SKIP_HOST_RE,
} = require("./cf-helper");

const UMPC_HOST_RE =
  /(^|\.)(bicolink\.com|bico\.link|bicosafe\.com|bicolink\.net|bclnk\.net|honmia\.com)$/i;

const SKIP_HOST_RE = new RegExp(
  `(${DEFAULT_SKIP_HOST_RE.source})|(^|\\.)(bicolink\\.com|bico\\.link|bicosafe\\.com|bicolink\\.net|bclnk\\.net|honmia\\.com)$`,
  "i"
);

function parseUmpcUrl(rawUrl) {
  const normalized = /^https?:\/\//i.test(String(rawUrl || "").trim())
    ? String(rawUrl || "").trim()
    : "https://" + String(rawUrl || "").trim();
  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error("URL Bicolink / UMPC tidak valid.");
  }
  if (!UMPC_HOST_RE.test(parsed.hostname)) {
    throw new Error(`Host ${parsed.hostname} bukan domain Bicolink / UMPC yang didukung.`);
  }
  return parsed;
}

async function bypassUmpc(inputUrl) {
  const t0 = Date.now();
  const steps = [];
  const result = {
    status: false,
    source: "umpc",
    data: null,
    error: null,
    execution_time_ms: 0,
  };

  try {
    const parsed = parseUmpcUrl(inputUrl);
    const session = new SmartHttpSession({ timeoutMs: 20000 });
    const res = await session.follow(parsed.href, { maxHops: 10 });
    steps.push(`GET ${parsed.hostname}${parsed.pathname} -> ${res.status}`);

    // Jika redirect langsung ke domain tujuan eksternal
    try {
      const finalHost = new URL(res.url).hostname.toLowerCase();
      if (res.url !== parsed.href && !SKIP_HOST_RE.test(finalHost)) {
        result.status = true;
        result.data = {
          source_url: parsed.href,
          bypassed_url: res.url,
          host: finalHost,
          steps,
        };
        result.execution_time_ms = Date.now() - t0;
        return result;
      }
    } catch {}

    const extracted = extractUrlFromText(res.text, res.url, SKIP_HOST_RE);
    if (extracted) {
      let destHost = "";
      try {
        destHost = new URL(extracted).hostname;
      } catch {}
      steps.push(`extracted -> ${destHost || extracted}`);
      result.status = true;
      result.data = {
        source_url: parsed.href,
        bypassed_url: extracted,
        host: destHost,
        steps,
      };
      result.execution_time_ms = Date.now() - t0;
      return result;
    }

    if (res.cfChallenge) {
      throw new Error(
        `Terhalang tantangan keamanan Cloudflare pada ${parsed.hostname} (HTTP ${res.status}).`
      );
    }

    throw new Error(
      `Tidak dapat mengekstrak URL tujuan dari ${parsed.hostname} (HTTP ${res.status}).`
    );
  } catch (err) {
    result.error = (err && err.message) || "Gagal memproses bypass UMPC / Bicolink.";
  }

  result.execution_time_ms = Date.now() - t0;
  return result;
}

module.exports = { bypass: bypassUmpc, bypassUmpc };
