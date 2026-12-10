import { Post, ProviderContext } from "../types";
import { getSearchDatabase, HanimeSearchItem, resolveBaseUrl } from "./hanimeApi";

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
    const db = await getSearchDatabase(providerContext.axios, signal);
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
    const query = (searchQuery || "").trim().toLowerCase();

    if (!query) {
      return getPosts({
        filter: "/browse/trending",
        page,
        providerValue,
        signal,
        providerContext,
      });
    }

    const db = await getSearchDatabase(providerContext.axios, signal);
    const terms = query.split(/\s+/).filter(Boolean);

    const matches = db.filter((item) => {
      const searchable = `${item.name || ""} ${item.search_titles || ""} ${(
        item.tags || []
      ).join(" ")}`.toLowerCase();
      return terms.every((term) => searchable.includes(term));
    });

    const pageSize = 24;
    const startIndex = (currentPage - 1) * pageSize;
    return toPosts(matches.slice(startIndex, startIndex + pageSize), baseUrl);
  } catch (err: any) {
    if (err.name === "CanceledError" || err.name === "AbortError") throw err;
    console.error(`[${providerValue}] getSearchPosts error:`, err.message || err);
    return [];
  }
};
