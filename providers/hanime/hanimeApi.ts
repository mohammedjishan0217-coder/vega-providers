import { ProviderContext } from "../types";

export const DEFAULT_BASE_URL = "https://hanime.tv";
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
  if (providerContext.getBaseUrl) {
    try {
      const url = await providerContext.getBaseUrl();
      if (url) return url.replace(/\/+$/, "");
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

export async function getSearchDatabase(
  axios: any,
  signal?: AbortSignal
): Promise<HanimeSearchItem[]> {
  const now = Date.now();
  if (cachedDb && now - cachedDbTime < 30 * 60 * 1000) {
    return cachedDb;
  }
  try {
    const res = await axios.get(SEARCH_DATABASE_URL, {
      headers: {
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
      signal,
    });
    const items = res?.data?.data;
    if (Array.isArray(items) && items.length > 0) {
      cachedDb = items;
      cachedDbTime = now;
      return items;
    }
  } catch (e: any) {
    if (e.name === "CanceledError" || e.name === "AbortError") throw e;
    console.error("[hanime] Failed to fetch search database:", e.message || e);
  }
  return cachedDb || [];
}
