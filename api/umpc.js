"use strict";

const {
  SmartHttpSession,
  extractUrlFromText,
  INTERMEDIATE_HOST_RE,
  DEFAULT_SKIP_HOST_RE,
} = require("./cf-helper");

const UMPC_HOST_RE =
  /(^|\.)(bicolink\.com|bico\.link|bicosafe\.com|bicolink\.net|bclnk\.net|honmia\.com)$/i;

const SKIP_HOST_RE = new RegExp(
  `(${DEFAULT_SKIP_HOST_RE.source})|(^|\\.)(bicolink\\.com|bico\\.link|bicosafe\\.com|bicolink\\.net|bclnk\\.net|honmia\\.com|nolatec\\.org)$`,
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

async function inspectIntermediatePage(session, pageUrl, steps) {
  const res = await session.follow(pageUrl, { maxHops: 12 });
  steps.push(`hop ${new URL(res.url).hostname}${new URL(res.url).pathname} -> ${res.status}`);

  // Cek jika redirect otomatis sudah sampai ke domain tujuan final
  try {
    const h = new URL(res.url).hostname.toLowerCase();
    if (!SKIP_HOST_RE.test(h) && !INTERMEDIATE_HOST_RE.test(h)) {
      return { finalUrl: res.url, nextHopUrl: "", res };
    }
  } catch {}

  // Cari URL tujuan final (bukan host perantara/iklan seperti nolatec.org/bicolink)
  const finalDest = extractUrlFromText(res.text, res.url, SKIP_HOST_RE, {
    allowIntermediate: false,
  });
  if (finalDest) {
    return { finalUrl: finalDest, nextHopUrl: "", res };
  }

  // Jika belum ketemu, cari link lanjutan pada halaman perantara (misalnya /4/<hash> atau /go/...)
  const nextHop = extractUrlFromText(res.text, res.url, DEFAULT_SKIP_HOST_RE, {
    allowIntermediate: true,
  });
  if (nextHop && nextHop !== res.url) {
    return { finalUrl: "", nextHopUrl: nextHop, res };
  }

  return { finalUrl: "", nextHopUrl: "", res };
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

    let currentUrl = parsed.href;
    let lastRes = null;

    for (let i = 0; i < 4; i++) {
      const stepRes = await inspectIntermediatePage(session, currentUrl, steps);
      lastRes = stepRes.res;

      if (stepRes.finalUrl) {
        let destHost = "";
        try {
          destHost = new URL(stepRes.finalUrl).hostname;
        } catch {}
        steps.push(`final -> ${destHost || stepRes.finalUrl}`);
        result.status = true;
        result.data = {
          source_url: parsed.href,
          bypassed_url: stepRes.finalUrl,
          host: destHost,
          steps,
        };
        result.execution_time_ms = Date.now() - t0;
        return result;
      }

      if (stepRes.nextHopUrl && stepRes.nextHopUrl !== currentUrl) {
        currentUrl = stepRes.nextHopUrl;
        continue;
      }
      break;
    }

    const landedHost = lastRes && lastRes.url ? new URL(lastRes.url).hostname.toLowerCase() : "";
    if (landedHost === "nolatec.org" || landedHost.endsWith(".nolatec.org")) {
      throw new Error(
        `Bicolink mengarah ke halaman gate/iklan ${lastRes.url} yang memproses tujuan secara client-side/interaktif.`
      );
    }

    if (lastRes && lastRes.cfChallenge) {
      throw new Error(
        `Terhalang tantangan keamanan Cloudflare pada ${landedHost || parsed.hostname} (HTTP ${lastRes.status}).`
      );
    }

    throw new Error(
      `Tidak dapat menemukan URL tujuan akhir dari ${parsed.hostname} (terhenti di ${lastRes ? lastRes.url : parsed.href}).`
    );
  } catch (err) {
    result.error = (err && err.message) || "Gagal memproses bypass UMPC / Bicolink.";
  }

  result.execution_time_ms = Date.now() - t0;
  return result;
}

module.exports = { bypass: bypassUmpc, bypassUmpc };
