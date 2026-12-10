import { ProviderContext, Stream, TextTracks } from "../types";
import { resolveBaseUrl } from "./posts";

function splitSetCookieHeader(raw: string | string[] | undefined): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(String);
  return String(raw).split(/,(?=\s*[A-Za-z0-9_.-]+=)/);
}

function extractCookiesAndXsrf(headers: any): { cookieHeader: string; xsrf: string } {
  const rawSetCookie = headers?.["set-cookie"] || headers?.["Set-Cookie"];
  const list = splitSetCookieHeader(rawSetCookie);
  const pairs = list
    .map((c) => String(c).split(";")[0].trim())
    .filter((p) => p.includes("="));
  const cookieHeader = pairs.join("; ");
  const xsrfMatch = cookieHeader.match(/XSRF-TOKEN=([^;]+)/);
  const xsrf = xsrfMatch ? decodeURIComponent(xsrfMatch[1]) : "";
  return { cookieHeader, xsrf };
}

function sortStreams(
  streams: Stream[],
  isDownload?: boolean,
  preferredQuality?: string
): Stream[] {
  const prefQ =
    parseInt(String(preferredQuality || "1080").replace(/[^0-9]/g, ""), 10) ||
    1080;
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

function buildStreamsFromApiData(
  data: any,
  baseUrl: string,
  preferAsiaCdn: boolean
): Stream[] {
  const streamUrl = data?.stream_url;
  const globalDomains: string[] = Array.isArray(data?.stream_domains)
    ? data.stream_domains
    : [];
  const asiaDomains: string[] = Array.isArray(data?.asia_stream_domains)
    ? data.asia_stream_domains
    : [];

  const domains = preferAsiaCdn
    ? [...asiaDomains, ...globalDomains]
    : [...globalDomains, ...asiaDomains];

  if (!streamUrl || domains.length === 0) return [];

  const domain = domains[0].replace(/\/+$/, "");
  const subtitles: TextTracks = [
    {
      title: "English",
      language: "en",
      type: "text/x-ssa" as any,
      uri: `${domain}/${streamUrl}/eng.ass`,
    },
  ];
  const headers = {
    Referer: `${baseUrl}/`,
    Origin: baseUrl,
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

  if (data?.resolution === "4k" || data?.has_4k || data?.uhd) {
    streams.push({
      server: "HStream DASH (4K 2160p)",
      link: `${domain}/${streamUrl}/2160/manifest.mpd`,
      type: "mpd",
      quality: "2160p",
      headers,
      subtitles,
    });
  }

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
    let preferAsiaCdn = false;
    try {
      const pref = await providerContext.kvStore?.get<string>("preferredQuality");
      if (pref) preferredQuality = pref;
      const asia = await providerContext.kvStore?.get<boolean>("preferAsiaCdn");
      if (typeof asia === "boolean") preferAsiaCdn = asia;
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

    const pageUrl = link.startsWith("http")
      ? link
      : `${baseUrl}${link.startsWith("/") ? "" : "/"}${link}`;

    const ua =
      providerContext.commonHeaders?.["User-Agent"] ||
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    try {
      const pageRes = await providerContext.axios.get(pageUrl, {
        headers: {
          ...providerContext.commonHeaders,
          "User-Agent": ua,
          Referer: `${baseUrl}/`,
        },
        timeout: 15000,
        signal,
        validateStatus: (s: number) => s < 500,
      });

      if (pageRes.status === 200 && typeof pageRes.data === "string") {
        const $ = providerContext.cheerio.load(pageRes.data);
        const episodeId =
          $("#e_id").attr("value") ||
          $("input[name='e_id']").attr("value") ||
          "";
        const { cookieHeader, xsrf: cookieXsrf } = extractCookiesAndXsrf(
          pageRes.headers
        );
        const metaCsrf = $("meta[name='csrf-token']").attr("content") || "";
        const xsrf = cookieXsrf || metaCsrf;

        if (episodeId && xsrf) {
          const apiHeaders: Record<string, string> = {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-XSRF-TOKEN": xsrf,
            "X-CSRF-TOKEN": metaCsrf || xsrf,
            Referer: pageUrl,
            Origin: baseUrl,
            "User-Agent": ua,
          };
          if (cookieHeader) apiHeaders["Cookie"] = cookieHeader;

          const apiRes = await providerContext.axios.post(
            `${baseUrl}/player/api`,
            { episode_id: String(episodeId) },
            {
              headers: apiHeaders,
              timeout: 15000,
              signal,
            }
          );

          const streams = buildStreamsFromApiData(
            apiRes?.data,
            baseUrl,
            preferAsiaCdn
          );
          if (streams.length > 0) {
            return sortStreams(streams, isDownload, preferredQuality);
          }
        }
      }
    } catch (e: any) {
      if (e.name === "CanceledError" || e.name === "AbortError") throw e;
      console.warn("[hstream] Direct API failed, trying WebView fallback:", e.message || e);
    }

    // WebView fallback (resolves Cloudflare / session & calls /player/api or captures <video>)
    if (providerContext.openWebView) {
      const injectedCode = `
        (function() {
          if (window.__hsHooked) return true;
          window.__hsHooked = true;
          var sent = false;
          function postStreams(list) {
            if (sent || !list || !list.length) return;
            sent = true;
            if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
              window.ReactNativeWebView.postMessage(JSON.stringify({ __waf: true, data: list }));
            }
          }
          var timer = setInterval(function() {
            if (sent) { clearInterval(timer); return; }
            try {
              var v = document.querySelector("video");
              var src = v && (v.currentSrc || v.src || (v.querySelector("source") && v.querySelector("source").src));
              if (src && src.indexOf("http") === 0) {
                postStreams([{
                  server: "HStream WebView",
                  link: src,
                  type: src.indexOf(".mpd") !== -1 ? "mpd" : (src.indexOf(".m3u8") !== -1 ? "m3u8" : "mp4"),
                  headers: { "Referer": "${baseUrl}/", "Origin": "${baseUrl}" }
                }]);
              }
            } catch (e) {}
          }, 800);
        })();
        true;
      `;

      const result = await providerContext.openWebView(pageUrl, {
        title: "Loading HStream...",
        timeoutMs: 35000,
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
    console.error("[hstream] getStream fatal error:", err.message || err);
    return [];
  }
};
