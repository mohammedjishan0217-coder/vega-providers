import { ProviderContext } from "../types";

export const DEFAULT_BASE_URL = "https://hanime.tv";
export const HSTREAM_BASE = "https://hstream.moe";
export const HENTAITV_BASE = "https://hentai.tv";
export const SEARCH_DATABASE_URL = "https://guest.freeanimehentai.net/api/v11/search_hvs";

export interface HanimeSearchItem {
  id: number;
  name: string;
  search_titles?: string;
  slug: string;
  description?: string;
  views?: number;
  cover_url?: string;
  poster_url?: string;
  brand?: string;
  likes?: number;
  tags?: string[];
  created_at_unix?: number;
  released_at_unix?: number;
}

export interface HentaiTvVideo {
  id: string;
  slug: string;
  title: string;
  titleSlug?: string;
  ep?: number;
  views?: number;
  likes?: number;
  brand?: string;
  quality?: string;
  tags?: string[];
  cover?: string;
  thumb?: string;
  backdrop?: string;
  embedUrl?: string;
  description?: string;
}

let cachedDb: HanimeSearchItem[] | null = null;
let cachedDbTime = 0;
let lastDbFailTime = 0;

export async function resolveBaseUrl(providerContext: ProviderContext): Promise<string> {
  try {
    const override = await providerContext.kvStore?.get<string>("baseUrlOverride");
    if (override && override.trim().length > 0) {
      return override.trim().replace(/\/+$/, "");
    }
  } catch {}
  const getBaseUrlFn = (providerContext as any).getBaseUrl;
  if (typeof getBaseUrlFn === "function") {
    try {
      const url = await getBaseUrlFn();
      if (url) return String(url).replace(/\/+$/, "");
    } catch {}
  }
  return DEFAULT_BASE_URL;
}

export function extractSlug(link: string): string {
  try {
    const clean = link.split("?")[0].split("#")[0].replace(/\/+$/, "");
    const parts = clean.split("/");
    return parts[parts.length - 1] || "";
  } catch {
    return "";
  }
}

export function normalizeText(str: string): string {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export async function getSearchDatabase(
  axios: any,
  signal?: AbortSignal,
  commonHeaders?: Record<string, string>
): Promise<HanimeSearchItem[]> {
  const now = Date.now();
  if (cachedDb && cachedDb.length > 0 && now - cachedDbTime < 30 * 60 * 1000) {
    return cachedDb;
  }
  // Skip waiting if search_hvs recently failed/timed out (5 min cooldown)
  if (lastDbFailTime > 0 && now - lastDbFailTime < 5 * 60 * 1000) {
    return [];
  }

  const headers = {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate, br",
    Origin: DEFAULT_BASE_URL,
    Referer: `${DEFAULT_BASE_URL}/`,
    "User-Agent":
      commonHeaders?.["User-Agent"] ||
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  };

  try {
    const res = await axios.get(SEARCH_DATABASE_URL, {
      headers,
      timeout: 5000,
      signal,
    });
    let payload = res?.data;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {}
    }
    const items = Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload)
      ? payload
      : null;
    if (Array.isArray(items) && items.length > 0) {
      cachedDb = items;
      cachedDbTime = now;
      lastDbFailTime = 0;
      return items;
    }
  } catch (e: any) {
    if (e.name === "CanceledError" || e.name === "AbortError") throw e;
    lastDbFailTime = now;
    console.warn("[hanime] search_hvs unavailable, using fallback:", e.message || e);
  }

  return cachedDb || [];
}

export function resolveHentaiTvImage(path?: string): string {
  if (!path) return "";
  if (path.startsWith("http")) return path;
  return `${HENTAITV_BASE}${path.startsWith("/") ? "" : "/"}${path}`;
}

export async function searchHentaiTv(
  axios: any,
  query: string,
  signal?: AbortSignal,
  commonHeaders?: Record<string, string>
): Promise<HentaiTvVideo[]> {
  try {
    const res = await axios.get(
      `${HENTAITV_BASE}/api/search?q=${encodeURIComponent(query)}`,
      {
        headers: {
          Accept: "application/json",
          "User-Agent":
            commonHeaders?.["User-Agent"] ||
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          Referer: `${HENTAITV_BASE}/`,
        },
        timeout: 8000,
        signal,
      }
    );
    let data = res?.data;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {}
    }
    return Array.isArray(data?.videos) ? data.videos : [];
  } catch (e: any) {
    if (e.name === "CanceledError" || e.name === "AbortError") throw e;
    return [];
  }
}

export function parseHentaiTvRscVideos(html: string): HentaiTvVideo[] {
  const results: HentaiTvVideo[] = [];
  const seen = new Set<string>();
  const re =
    /\{\\"id\\":\\"([^\\"]+)\\",\\"slug\\":\\"([^\\"]+)\\",\\"title\\":\\"([^\\"]+)\\"[\s\S]*?\\"cover\\":\\"([^\\"]+)\\"[\s\S]*?(?:\\"embedUrl\\":\\"([^\\"]+)\\")?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const slug = m[2];
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    results.push({
      id: m[1],
      slug,
      title: m[3],
      cover: m[4],
      embedUrl: m[5] || undefined,
    });
  }
  return results;
}
