"use strict";

const mgvt = require("./mgvt");
const umpc = require("./umpc");
const lv = require("./lv");
const social = require("./social");

const ENGINES = {
  mgvt: { label: "MGVT (SafelinkU / SFL)", run: (u, o) => mgvt.bypass(u, o) },
  umpc: { label: "UMPC (Bicolink)", run: (u, o) => umpc.bypass(u, o) },
  lv: { label: "LV (Linkvertise)", run: (u, o) => lv.bypass(u, o) },
  social: { label: "SOCIAL (Social Unlock)", run: (u, o) => social.bypass(u, o) },
};

const HOSTS = [
  { test: /(^|\.)(sfl\.gl|(khadd?avi)\.(com|net))$/i, engine: "mgvt" },
  {
    test: /(^|\.)(bicolink\.com|bico\.link|bicosafe\.com|bicolink\.net|bclnk\.net|honmia\.com)$/i,
    engine: "umpc",
  },
  {
    test: /(^|\.)(linkvertise\.(com|net|download)|link-to\.net|file-link\.net|direct-link\.net)$/i,
    engine: "lv",
  },
  {
    test: /(^|\.)(rekonise\.com|sub2unlock\.(com|net)|ytsubme\.com|sub4unlock\.(io|com|co|net|org|me)|unlocknow\.net|sub2get\.com|subfinal\.com|mboost\.me|social-unlock\.com|socialwolvez\.com|paster\.(so|gg)|cuty\.io|adfoc\.us|mendationforc\.info)$/i,
    engine: "social",
  },
];

function normalizeInputUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  return /^https?:\/\//i.test(s) ? s : "https://" + s;
}

function pickEngine(url) {
  let host = "";
  try {
    const normalized = normalizeInputUrl(url);
    host = new URL(normalized).hostname.toLowerCase();
  } catch {
    return null;
  }
  const hit = HOSTS.find((e) => e.test.test(host));
  return hit ? hit.engine : null;
}

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With");
}

async function resolveRequest(req) {
  const hostHdr = (req && req.headers && req.headers.host) || "localhost";
  const rawReqUrl = (req && req.url) || "/";
  const u = new URL(rawReqUrl, `http://${hostHdr}`);

  let target = u.searchParams.get("url") || "";
  let forced = u.searchParams.get("engine") || "";

  if (!target && req && req.method === "POST") {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const rawBody = Buffer.concat(chunks).toString("utf8").trim();
      if (rawBody) {
        if (rawBody.startsWith("{")) {
          const parsed = JSON.parse(rawBody);
          target = parsed.url || parsed.link || target;
          forced = parsed.engine || forced;
        } else {
          const params = new URLSearchParams(rawBody);
          target = params.get("url") || params.get("link") || target;
          forced = params.get("engine") || forced;
        }
      }
    } catch {}
  }

  target = normalizeInputUrl(target);
  const engine = forced && ENGINES[forced] ? forced : target ? pickEngine(target) : null;

  if (!target) {
    return {
      status: 400,
      payload: {
        status: false,
        error: "Parameter url wajib diisi.",
        engines: Object.keys(ENGINES),
      },
    };
  }

  if (!engine) {
    return {
      status: 422,
      payload: {
        status: false,
        error: "Engine tidak dikenal atau tidak didukung untuk host tersebut.",
        supported_engines: Object.keys(ENGINES),
      },
    };
  }

  try {
    const result = await ENGINES[engine].run(target, {});
    const isOk = Boolean(result && result.status && result.data && result.data.bypassed_url);
    return {
      status: isOk ? 200 : 502,
      payload: {
        ...result,
        status: isOk,
        engine,
        engine_label: ENGINES[engine].label,
      },
    };
  } catch (e) {
    return {
      status: 500,
      payload: {
        status: false,
        engine,
        engine_label: ENGINES[engine].label,
        error: (e && e.message) || "Terjadi kesalahan internal saat memproses bypass.",
      },
    };
  }
}

function sendJson(res, status, payload) {
  setCorsHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

async function handle(req, res) {
  setCorsHeaders(res);
  if (req && req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  const { status, payload } = await resolveRequest(req);
  sendJson(res, status, payload);
}

module.exports = handle;
module.exports.handle = handle;
module.exports.default = handle;
module.exports.resolveRequest = resolveRequest;
module.exports.pickEngine = pickEngine;
module.exports.ENGINES = ENGINES;
