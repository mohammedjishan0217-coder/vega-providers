import { ProviderContext, Stream, TextTracks } from "../types";
import { extractSlug, resolveBaseUrl } from "./hanimeApi";

const INSECURE_SECRET = "htv-insecure-handshake-v1";
const INSECURE_AAD = "htv-insecure-v1";
const HSTREAM_BASE = "https://hstream.moe";

function toBase64Url(buf: ArrayBuffer | Uint8Array): string {
  let bin = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.byteLength; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  if (typeof btoa === "function") {
    return btoa(bin)
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  }
  return Buffer.from(bin, "binary")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(str: string): Uint8Array {
  let p = str.replace(/-/g, "+").replace(/_/g, "/");
  while (p.length % 4) p += "=";
  if (typeof atob === "function") {
    const bin = atob(p);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  const bin = Buffer.from(p, "base64").toString("binary");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function sha256Hex(str: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  try {
    const nodeCrypto = require("crypto");
    return nodeCrypto.createHash("sha256").update(str).digest("hex");
  } catch {}
  throw new Error("SHA-256 not available in runtime");
}

async function encryptPayload(
  payloadStr: string,
  keyStr: string,
  aadStr: string
): Promise<{ iv: string; tag: string; data: string }> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const rawKey = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(keyStr)
    );
    const encKey = await crypto.subtle.importKey(
      "raw",
      rawKey,
      { name: "AES-GCM" },
      false,
      ["encrypt"]
    );
    const iv = new Uint8Array(12);
    crypto.getRandomValues(iv);
    const enc = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: new TextEncoder().encode(aadStr),
        tagLength: 128,
      },
      encKey,
      new TextEncoder().encode(payloadStr)
    );
    const encBytes = new Uint8Array(enc);
    return {
      iv: toBase64Url(iv),
      tag: toBase64Url(encBytes.slice(-16)),
      data: toBase64Url(encBytes.slice(0, -16)),
    };
  }
  try {
    const nodeCrypto = require("crypto");
    const key = nodeCrypto.createHash("sha256").update(keyStr).digest();
    const iv = nodeCrypto.randomBytes(12);
    const cipher = nodeCrypto.createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(aadStr));
    const data = Buffer.concat([
      cipher.update(payloadStr, "utf8"),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return {
      iv: toBase64Url(iv),
      tag: toBase64Url(tag),
      data: toBase64Url(data),
    };
  } catch {}
  throw new Error("AES-GCM encryption not supported");
}

async function decryptToken(
  xToken: string,
  keyStr: string,
  aadStr: string
): Promise<any> {
  const parsedEnv = JSON.parse(
    new TextDecoder().decode(fromBase64Url(xToken))
  );
  const iv = fromBase64Url(parsedEnv.iv);
  const data = fromBase64Url(parsedEnv.data);
  const tag = fromBase64Url(parsedEnv.tag);

  if (typeof crypto !== "undefined" && crypto.subtle) {
    const rawKey = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(keyStr)
    );
    const decKey = await crypto.subtle.importKey(
      "raw",
      rawKey,
      { name: "AES-GCM" },
      false,
      ["decrypt"]
    );
    const combined = new Uint8Array(data.length + tag.length);
    combined.set(data, 0);
    combined.set(tag, data.length);
    const dec = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: new TextEncoder().encode(aadStr),
        tagLength: 128,
      },
      decKey,
      combined
    );
    return JSON.parse(new TextDecoder().decode(dec));
  }
  try {
    const nodeCrypto = require("crypto");
    const rawKey = nodeCrypto.createHash("sha256").update(keyStr).digest();
    const decipher = nodeCrypto.createDecipheriv(
      "aes-256-gcm",
      rawKey,
      Buffer.from(iv)
    );
    decipher.setAAD(Buffer.from(aadStr));
    decipher.setAuthTag(Buffer.from(tag));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(data)),
      decipher.final(),
    ]);
    return JSON.parse(dec.toString("utf8"));
  } catch {}
  throw new Error("AES-GCM decryption not supported");
}

async function executeDirectHandshake(
  baseUrl: string,
  slug: string,
  providerContext: ProviderContext,
  signal?: AbortSignal
): Promise<Stream[]> {
  const time = Math.floor(Date.now() / 1000);
  const origin = baseUrl;
  const sigRaw = `${time},Xkdi29,${origin},mn2,${time}`;
  const sig = await sha256Hex(sigRaw);

  const csrfRes = await providerContext.axios.get("https://ct.hanime.tv/csrf-token", {
    headers: {
      ...providerContext.commonHeaders,
      Referer: `${baseUrl}/`,
      Origin: origin,
    },
    signal,
  });
  const csrf = csrfRes.data?.csrf_token;
  if (!csrf) throw new Error("Could not acquire csrf_token");

  const payload = {
    timestamp_unix: time,
    directive: "htv_player_handshake",
    slug,
  };
  const env = await encryptPayload(
    JSON.stringify(payload),
    INSECURE_SECRET,
    INSECURE_AAD
  );
  const token = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ v: 1, alg: "AES-256-GCM", ...env }))
  );

  const hsRes = await providerContext.axios.post(
    "https://auth.hanime.tv/api/v11/handshake",
    { token, csrf_token: csrf },
    {
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent":
          providerContext.commonHeaders?.["User-Agent"] ||
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Origin: origin,
        Referer: `${baseUrl}/videos/hentai/${slug}`,
        "x-signature-version": "web2",
        "x-signature": sig,
        "x-time": String(time),
        "x-csrf-token": csrf,
      },
      signal,
    }
  );

  const xToken =
    hsRes.headers?.["x-token"] ||
    (typeof hsRes.headers?.get === "function" ? hsRes.headers.get("x-token") : undefined);

  if (!xToken) {
    throw new Error(`Handshake failed with status: ${hsRes.status}`);
  }

  const data = await decryptToken(xToken, INSECURE_SECRET, INSECURE_AAD);
  const sources = (data && data.sources) || [];
  const streams: Stream[] = [];

  for (const item of sources) {
    if (!item || !item.src || item.src.length === 0) continue;
    const hlsUrl = item.src.startsWith("http") ? item.src : `${baseUrl}${item.src}`;
    const qLabel = item.label || (item.height ? `${item.height}p` : "720p");
    streams.push({
      server: `Hanime CDN (${qLabel})`,
      link: hlsUrl,
      type: "m3u8",
      quality: qLabel,
      headers: {
        Referer: `${baseUrl}/`,
        Origin: baseUrl,
      },
    });
  }

  return streams;
}

function parseSlugForQuery(slug: string): { baseSlug: string; query: string; epNum: number } {
  const epMatch = slug.match(/(?:-episode-|-ep-|-)(\d+)$/i);
  const epNum = epMatch ? parseInt(epMatch[1], 10) : 1;
  const baseSlug = slug
    .replace(/(?:-episode-|-ep-|-)(\d+)$/i, "")
    .replace(/(?:-season-\d+|-the-animation|-ova)$/i, "")
    .trim();
  const query = baseSlug.replace(/-/g, " ").trim();
  return { baseSlug, query, epNum };
}

function extractCookiesAndXsrf(headers: any): { cookieHeader: string; xsrf: string } {
  const rawSetCookie = headers?.["set-cookie"] || headers?.["Set-Cookie"];
  const list: string[] = Array.isArray(rawSetCookie)
    ? rawSetCookie
    : typeof rawSetCookie === "string"
    ? [rawSetCookie]
    : [];
  const pairs = list
    .map((c) => String(c).split(";")[0].trim())
    .filter(Boolean);
  const cookieHeader = pairs.join("; ");
  const xsrfMatch = cookieHeader.match(/XSRF-TOKEN=([^;]+)/);
  const xsrf = xsrfMatch ? decodeURIComponent(xsrfMatch[1]) : "";
  return { cookieHeader, xsrf };
}

async function resolveHstreamEpisodePage(
  pageUrl: string,
  providerContext: ProviderContext,
  signal?: AbortSignal
): Promise<Stream[]> {
  const ua =
    providerContext.commonHeaders?.["User-Agent"] ||
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

  const pageRes = await providerContext.axios.get(pageUrl, {
    headers: {
      "User-Agent": ua,
      Referer: `${HSTREAM_BASE}/`,
    },
    signal,
    validateStatus: (s: number) => s < 500,
  });

  if (pageRes.status !== 200 || typeof pageRes.data !== "string") {
    return [];
  }

  const $ = providerContext.cheerio.load(pageRes.data);
  const episodeId = $("#e_id").attr("value") || "";
  if (!episodeId) return [];

  const { cookieHeader, xsrf } = extractCookiesAndXsrf(pageRes.headers);
  if (!xsrf) return [];

  const apiRes = await providerContext.axios.post(
    `${HSTREAM_BASE}/player/api`,
    { episode_id: String(episodeId) },
    {
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-XSRF-TOKEN": xsrf,
        Cookie: cookieHeader,
        Referer: pageUrl,
        Origin: HSTREAM_BASE,
        "User-Agent": ua,
      },
      signal,
    }
  );

  const data = apiRes?.data;
  const streamUrl = data?.stream_url;
  const domains: string[] = [
    ...(Array.isArray(data?.stream_domains) ? data.stream_domains : []),
    ...(Array.isArray(data?.asia_stream_domains) ? data.asia_stream_domains : []),
  ];
  if (!streamUrl || domains.length === 0) return [];

  const domain = domains[0].replace(/\/+$/, "");
  const subtitles: TextTracks = [
    {
      title: "English",
      language: "en",
      type: "text/x-ssa",
      uri: `${domain}/${streamUrl}/eng.ass`,
    },
  ];
  const headers = {
    Referer: `${HSTREAM_BASE}/`,
    Origin: HSTREAM_BASE,
  };

  const streams: Stream[] = [
    {
      server: "HStream MP4 (720p)",
      link: `${domain}/${streamUrl}/x264.720p.mp4`,
      type: "mp4",
      quality: "720p",
      headers,
      subtitles,
    },
    {
      server: "HStream DASH (1080p)",
      link: `${domain}/${streamUrl}/1080/manifest.mpd`,
      type: "mpd",
      quality: "1080p",
      headers,
      subtitles,
    },
    {
      server: "HStream DASH (720p)",
      link: `${domain}/${streamUrl}/720/manifest.mpd`,
      type: "mpd",
      quality: "720p",
      headers,
      subtitles,
    },
  ];

  if (domains.length > 1) {
    const mirror = domains[1].replace(/\/+$/, "");
    streams.push({
      server: "HStream Mirror MP4 (720p)",
      link: `${mirror}/${streamUrl}/x264.720p.mp4`,
      type: "mp4",
      quality: "720p",
      headers,
      subtitles,
    });
  }

  return streams;
}

async function fetchFromHstream(
  slug: string,
  providerContext: ProviderContext,
  signal?: AbortSignal
): Promise<Stream[]> {
  const { baseSlug, query, epNum } = parseSlugForQuery(slug);
  if (!baseSlug) return [];

  // 1. Try direct candidate URL first (e.g. overflow-season-1 -> overflow-1)
  const directCandidate = `${HSTREAM_BASE}/hentai/${baseSlug}-${epNum}`;
  try {
    const direct = await resolveHstreamEpisodePage(directCandidate, providerContext, signal);
    if (direct.length > 0) return direct;
  } catch {}

  // 2. Search hstream.moe
  const ua =
    providerContext.commonHeaders?.["User-Agent"] ||
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

  const words = query.split(/\s+/).filter(Boolean);
  const searchQueries = [query];
  if (words.length > 2) searchQueries.push(words.slice(0, 2).join(" "));

  for (const q of searchQueries) {
    try {
      const searchUrl = `${HSTREAM_BASE}/search?search=${encodeURIComponent(q)}`;
      const res = await providerContext.axios.get(searchUrl, {
        headers: { "User-Agent": ua, Referer: `${HSTREAM_BASE}/` },
        signal,
      });
      const $ = providerContext.cheerio.load(res.data);
      const links: string[] = [];
      $("a[href*='/hentai/']").each((_: number, el: any) => {
        const href = $(el).attr("href") || "";
        if (/\/hentai\/[a-z0-9-]+-\d+$/i.test(href)) {
          const full = href.startsWith("http") ? href : `${HSTREAM_BASE}${href}`;
          if (!links.includes(full)) links.push(full);
        }
      });

      if (links.length === 0) continue;

      // Prefer exact episode number match, then best word overlap
      const targetEpSuffix = `-${epNum}`;
      const scored = links.map((href) => {
        let score = 0;
        if (href.endsWith(targetEpSuffix)) score += 100;
        const lower = href.toLowerCase();
        for (const w of words) {
          if (w.length >= 3 && lower.includes(w)) score += 10;
        }
        return { href, score };
      });
      scored.sort((a, b) => b.score - a.score);

      const streams = await resolveHstreamEpisodePage(
        scored[0].href,
        providerContext,
        signal
      );
      if (streams.length > 0) return streams;
    } catch (e: any) {
      if (e.name === "CanceledError" || e.name === "AbortError") throw e;
    }
  }

  return [];
}

function sortStreams(streams: Stream[], isDownload?: boolean, preferredQuality?: string): Stream[] {
  const prefQ = parseInt(String(preferredQuality || "1080").replace(/[^0-9]/g, ""), 10) || 1080;
  return [...streams].sort((a, b) => {
    if (isDownload) {
      const aMp4 = a.type === "mp4" ? 1 : 0;
      const bMp4 = b.type === "mp4" ? 1 : 0;
      if (aMp4 !== bMp4) return bMp4 - aMp4;
    }
    const qA = parseInt(String(a.quality || "0").replace(/[^0-9]/g, ""), 10) || 0;
    const qB = parseInt(String(b.quality || "0").replace(/[^0-9]/g, ""), 10) || 0;
    if (qA === prefQ && qB !== prefQ) return -1;
    if (qB === prefQ && qA !== prefQ) return 1;
    return qB - qA;
  });
}

export const getStream = async function ({
  link,
  type,
  signal,
  providerContext,
  isDownload,
}: {
  link: string;
  type?: string;
  signal?: AbortSignal;
  providerContext: ProviderContext;
  isDownload?: boolean;
}): Promise<Stream[]> {
  try {
    const baseUrl = await resolveBaseUrl(providerContext);
    let preferredQuality = "1080p";
    try {
      const pref = await providerContext.kvStore?.get<string>("preferredQuality");
      if (pref) preferredQuality = pref;
    } catch {}

    if (/\.(m3u8|mpd|mp4|mkv)(\?.*)?$/i.test(link)) {
      const streamType = link.includes(".m3u8")
        ? "m3u8"
        : link.includes(".mpd")
        ? "mpd"
        : "mp4";
      return [
        {
          server: "Direct Stream",
          link,
          type: streamType,
          headers: {
            Referer: `${baseUrl}/`,
            Origin: baseUrl,
          },
        },
      ];
    }

    const slug = extractSlug(link);
    if (!slug) return [];

    // Attempt 1: Direct programmatic hanime.tv handshake
    try {
      const directStreams = await executeDirectHandshake(
        baseUrl,
        slug,
        providerContext,
        signal
      );
      if (directStreams && directStreams.length > 0) {
        return sortStreams(directStreams, isDownload, preferredQuality);
      }
    } catch (directErr: any) {
      console.warn(
        "[hanime] Direct handshake failed, trying hstream fallback:",
        directErr.message || directErr
      );
    }

    // Attempt 2: Direct HStream resolution (no Cloudflare, fast MP4 + DASH + subtitles)
    try {
      const hstreamStreams = await fetchFromHstream(slug, providerContext, signal);
      if (hstreamStreams && hstreamStreams.length > 0) {
        return sortStreams(hstreamStreams, isDownload, preferredQuality);
      }
    } catch (hsErr: any) {
      if (hsErr.name === "CanceledError" || hsErr.name === "AbortError") throw hsErr;
      console.warn("[hanime] HStream fallback failed:", hsErr.message || hsErr);
    }

    // Attempt 3: WebView fallback (waits for Cloudflare clearance & hooks player network/video)
    if (providerContext.openWebView) {
      const watchUrl = link.startsWith("http")
        ? link
        : `${baseUrl}/videos/hentai/${slug}`;

      const injectedCode = `
        (function() {
          if (window.__htvHooked) return true;
          window.__htvHooked = true;
          var sent = false;
          function postStreams(list) {
            if (sent || !list || !list.length) return;
            sent = true;
            if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
              window.ReactNativeWebView.postMessage(JSON.stringify({ __waf: true, data: list }));
            }
          }

          var origFetch = window.fetch;
          window.fetch = async function() {
            var res = await origFetch.apply(this, arguments);
            try {
              var url = String(arguments[0] && arguments[0].url ? arguments[0].url : arguments[0]);
              if (url.indexOf(".m3u8") !== -1) {
                postStreams([{ server: "Hanime WebView", link: url, type: "m3u8", headers: { "Referer": "${baseUrl}/", "Origin": "${baseUrl}" } }]);
              }
            } catch (e) {}
            return res;
          };

          var timer = setInterval(function() {
            if (sent) { clearInterval(timer); return; }
            try {
              var v = document.querySelector("video");
              if (v && v.src && v.src.indexOf("http") === 0) {
                postStreams([{
                  server: "Hanime WebView",
                  link: v.src,
                  type: v.src.indexOf(".m3u8") !== -1 ? "m3u8" : "mp4",
                  headers: { "Referer": "${baseUrl}/", "Origin": "${baseUrl}" }
                }]);
              }
            } catch (e) {}
          }, 1500);
        })();
        true;
      `;

      const result = await providerContext.openWebView(watchUrl, {
        title: "Loading Hanime Stream...",
        timeoutMs: 45000,
        injectedJavaScript: injectedCode,
      });

      let data = result?.data;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch {}
      }

      if (Array.isArray(data) && data.length > 0) {
        const valid = data.filter((s) => s && s.link);
        if (valid.length > 0) {
          return sortStreams(valid, isDownload, preferredQuality);
        }
      }
    }

    return [];
  } catch (err: any) {
    console.error("[hanime] getStream fatal error:", err.message || err);
    return [];
  }
};
