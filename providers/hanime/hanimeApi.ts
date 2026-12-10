import { ProviderContext } from "../types";

export const DEFAULT_BASE_URL = "https://hanime.tv";
export const HSTREAM_BASE = "https://hstream.moe";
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

let cachedDb: HanimeSearchItem[] | null = null;
let cachedDbTime = 0;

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

  const headers = {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate, br",
    Origin: DEFAULT_BASE_URL,
    Referer: `${DEFAULT_BASE_URL}/`,
    "User-Agent":
      commonHeaders?.["User-Agent"] ||
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await axios.get(SEARCH_DATABASE_URL, {
        headers,
        timeout: 25000,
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
        return items;
      }
    } catch (e: any) {
      if (e.name === "CanceledError" || e.name === "AbortError") throw e;
      console.error(
        `[hanime] Failed to fetch search database (attempt ${attempt + 1}):`,
        e.message || e
      );
    }
  }

  return cachedDb || [];
}
