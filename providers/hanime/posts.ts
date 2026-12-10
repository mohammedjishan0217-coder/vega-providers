import { Post, ProviderContext } from "../types";
import {
  getSearchDatabase,
  HanimeSearchItem,
  HENTAITV_BASE,
  HSTREAM_BASE,
  normalizeText,
  parseHentaiTvRscVideos,
  resolveBaseUrl,
  resolveHentaiTvImage,
  searchHentaiTv,
} from "./hanimeApi";

function toPosts(items: HanimeSearchItem[], baseUrl: string): Post[] {
  const posts: Post[] = [];
  for (const item of items) {
    if (item && item.slug && item.name) {
      posts.push({
        title: item.name,
        link: `${baseUrl}/videos/hentai/${item.slug}`,
        image: item.cover_url || item.poster_url || "",
      });
    }
  }
  return posts;
}

async function fetchHentaiTvCatalogFallback(
  filter: string,
  page: number,
  providerContext: ProviderContext,
  signal?: AbortSignal
): Promise<Post[]> {
  try {
    const ua =
      providerContext.commonHeaders?.["User-Agent"] ||
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    if (filter && filter.startsWith("/browse/tags/")) {
      const rawTag = filter.replace("/browse/tags/", "").split("?")[0];
      const tag = decodeURIComponent(rawTag).trim();
      const videos = await searchHentaiTv(
        providerContext.axios,
        tag,
        signal,
        providerContext.commonHeaders
      );
      if (videos.length > 0) {
        const pageSize = 24;
        const start = (page - 1) * pageSize;
        return videos.slice(start, start + pageSize).map((v) => ({
          title: v.ep ? `${v.title} (Ep ${v.ep})` : v.title,
          link: `${HENTAITV_BASE}/watch/${v.slug}`,
          image: resolveHentaiTvImage(v.cover || v.thumb),
        }));
      }
    }

    const url =
      filter === "/browse/trending"
        ? `${HENTAITV_BASE}/trending`
        : `${HENTAITV_BASE}/browse?page=${page}`;

    const res = await providerContext.axios.get(url, {
      headers: {
        ...providerContext.commonHeaders,
        "User-Agent": ua,
        Referer: `${HENTAITV_BASE}/`,
      },
      timeout: 8000,
      signal,
    });
    if (typeof res?.data !== "string") return [];
    const videos = parseHentaiTvRscVideos(res.data);
    const pageSize = 24;
    const start = filter === "/browse/trending" ? (page - 1) * pageSize : 0;
    return videos.slice(start, start + pageSize).map((v) => ({
      title: v.title,
      link: `${HENTAITV_BASE}/watch/${v.slug}`,
      image: resolveHentaiTvImage(v.cover || v.thumb),
    }));
  } catch (e: any) {
    if (e.name === "CanceledError" || e.name === "AbortError") throw e;
    return [];
  }
}

async function fetchHstreamPostsFallback(
  url: string,
  providerContext: ProviderContext,
  signal?: AbortSignal
): Promise<Post[]> {
  try {
    const ua =
      providerContext.commonHeaders?.["User-Agent"] ||
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    const res = await providerContext.axios.get(url, {
      headers: {
        ...providerContext.commonHeaders,
        "User-Agent": ua,
        Referer: `${HSTREAM_BASE}/`,
      },
      timeout: 6000,
      signal,
    });

    if (typeof res?.data !== "string") return [];
    const $ = providerContext.cheerio.load(res.data);
    const posts: Post[] = [];
    const seen = new Set<string>();

    $("a[href*='/hentai/']").each((_: number, el: any) => {
      const href = $(el).attr("href") || "";
      if (!/\/hentai\/[a-z0-9-]+/i.test(href)) return;
      const fullLink = href.startsWith("http")
        ? href
        : `${HSTREAM_BASE}${href.startsWith("/") ? "" : "/"}${href}`;
      if (seen.has(fullLink)) return;

      const imgEl = $(el).find("img").first();
      let image = imgEl.attr("data-src") || imgEl.attr("src") || "";
      if (image && !image.startsWith("http")) {
        image = `${HSTREAM_BASE}${image.startsWith("/") ? "" : "/"}${image}`;
      }

      let title =
        $(el).find("h3, h4, .title, .name, p").first().text().trim() ||
        imgEl.attr("alt")?.trim() ||
        $(el).attr("title")?.trim() ||
        "";
      title = title.replace(/\s+/g, " ").trim();
      if (!title) {
        title =
          fullLink
            .split("/")
            .pop()
            ?.replace(/-/g, " ")
            .replace(/\b\w/g, (c) => c.toUpperCase()) || "Video";
      }

      seen.add(fullLink);
      posts.push({
        title,
        link: fullLink,
        image,
      });
    });

    return posts;
  } catch (e: any) {
    if (e.name === "CanceledError" || e.name === "AbortError") throw e;
    return [];
  }
}

export const getPosts = async function ({
  filter,
  page,
  providerValue,
  signal,
  providerContext,
}: {
  filter: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  try {
    const baseUrl = await resolveBaseUrl(providerContext);
    const currentPage = Math.max(1, page || 1);
    const db = await getSearchDatabase(
      providerContext.axios,
      signal,
      providerContext.commonHeaders
    );

    if (db.length > 0) {
      let list: HanimeSearchItem[] = [...db];

      if (filter && filter.startsWith("/browse/tags/")) {
        const rawTag = filter.replace("/browse/tags/", "").split("?")[0];
        const tag = decodeURIComponent(rawTag).trim().toLowerCase();
        list = list.filter((item) =>
          (item.tags || []).some((t) => String(t).toLowerCase() === tag)
        );
        list.sort((a, b) => (b.released_at_unix || 0) - (a.released_at_unix || 0));
      } else if (filter === "/browse/trending") {
        const nowSec = Math.floor(Date.now() / 1000);
        list.sort((a, b) => {
          const ageA = Math.max(30, (nowSec - (a.released_at_unix || 0)) / 86400);
          const ageB = Math.max(30, (nowSec - (b.released_at_unix || 0)) / 86400);
          const scoreA = (a.views || 0) / ageA;
          const scoreB = (b.views || 0) / ageB;
          return scoreB - scoreA;
        });
      } else if (filter.includes("order=released_at_desc")) {
        list.sort((a, b) => (b.released_at_unix || 0) - (a.released_at_unix || 0));
      } else if (filter.includes("order=views_desc")) {
        list.sort((a, b) => (b.views || 0) - (a.views || 0));
      } else if (filter.includes("order=likes_desc")) {
        list.sort((a, b) => (b.likes || 0) - (a.likes || 0));
      } else {
        list.sort((a, b) => (b.created_at_unix || 0) - (a.created_at_unix || 0));
      }

      const pageSize = 24;
      const startIndex = (currentPage - 1) * pageSize;
      return toPosts(list.slice(startIndex, startIndex + pageSize), baseUrl);
    }

    // Fast fallback 1: hentai.tv
    const htvPosts = await fetchHentaiTvCatalogFallback(
      filter,
      currentPage,
      providerContext,
      signal
    );
    if (htvPosts.length > 0) return htvPosts;

    // Fallback 2: hstream.moe
    const orderParam = filter.includes("views")
      ? "view-desc"
      : filter.includes("likes")
      ? "like-desc"
      : "recently-uploaded";
    const fallbackUrl =
      filter && filter.startsWith("/browse/tags/")
        ? `${HSTREAM_BASE}/search?tags=${encodeURIComponent(
            decodeURIComponent(filter.replace("/browse/tags/", "").split("?")[0])
          )}&page=${currentPage}`
        : `${HSTREAM_BASE}/search?order=${orderParam}&page=${currentPage}`;

    return await fetchHstreamPostsFallback(fallbackUrl, providerContext, signal);
  } catch (err: any) {
    if (err.name === "CanceledError" || err.name === "AbortError") throw err;
    console.error(`[${providerValue}] getPosts error:`, err.message || err);
    return [];
  }
};

export const getSearchPosts = async function ({
  searchQuery,
  page,
  providerValue,
  signal,
  providerContext,
}: {
  searchQuery: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  try {
    const baseUrl = await resolveBaseUrl(providerContext);
    const currentPage = Math.max(1, page || 1);
    const rawQuery = (searchQuery || "").trim().toLowerCase();
    const normQuery = normalizeText(rawQuery);

    if (!normQuery) {
      return getPosts({
        filter: "/browse/trending",
        page,
        providerValue,
        signal,
        providerContext,
      });
    }

    const db = await getSearchDatabase(
      providerContext.axios,
      signal,
      providerContext.commonHeaders
    );

    if (db.length > 0) {
      const terms = normQuery.split(/\s+/).filter(Boolean);
      const scored: { item: HanimeSearchItem; score: number }[] = [];

      for (const item of db) {
        const normName = normalizeText(item.name || "");
        const normTitles = normalizeText(item.search_titles || "");
        const normSlug = normalizeText(item.slug || "");
        const normBrand = normalizeText(item.brand || "");
        const normTags = normalizeText((item.tags || []).join(" "));

        const combined = `${normName} ${normTitles} ${normSlug} ${normBrand} ${normTags}`;
        const rawCombined = `${item.name || ""} ${item.search_titles || ""} ${
          item.slug || ""
        }`.toLowerCase();

        const matchesNorm = terms.every((t) => combined.includes(t));
        const matchesRaw =
          !matchesNorm &&
          rawQuery
            .split(/\s+/)
            .filter(Boolean)
            .every((t) => rawCombined.includes(t));

        if (!matchesNorm && !matchesRaw) continue;

        let score = Math.log10((item.views || 1) + 1) * 5;
        if (normName === normQuery) score += 1000;
        else if (normName.startsWith(normQuery)) score += 500;
        else if (terms.every((t) => normName.includes(t))) score += 250;
        else if (terms.every((t) => normTitles.includes(t))) score += 120;
        else if (terms.every((t) => normSlug.includes(t))) score += 80;

        scored.push({ item, score });
      }

      scored.sort((a, b) => b.score - a.score);
      const pageSize = 24;
      const startIndex = (currentPage - 1) * pageSize;
      return toPosts(
        scored.slice(startIndex, startIndex + pageSize).map((s) => s.item),
        baseUrl
      );
    }

    // Fast fallback 1: hentai.tv JSON API
    const htvVideos = await searchHentaiTv(
      providerContext.axios,
      rawQuery,
      signal,
      providerContext.commonHeaders
    );
    if (htvVideos.length > 0) {
      const pageSize = 24;
      const startIndex = (currentPage - 1) * pageSize;
      return htvVideos.slice(startIndex, startIndex + pageSize).map((v) => ({
        title: v.ep ? `${v.title} (Ep ${v.ep})` : v.title,
        link: `${HENTAITV_BASE}/watch/${v.slug}`,
        image: resolveHentaiTvImage(v.cover || v.thumb),
      }));
    }

    // Fallback 2: hstream.moe
    const fallbackUrl = `${HSTREAM_BASE}/search?search=${encodeURIComponent(
      rawQuery
    )}&page=${currentPage}`;
    return await fetchHstreamPostsFallback(fallbackUrl, providerContext, signal);
  } catch (err: any) {
    if (err.name === "CanceledError" || err.name === "AbortError") throw err;
    console.error(`[${providerValue}] getSearchPosts error:`, err.message || err);
    return [];
  }
};
