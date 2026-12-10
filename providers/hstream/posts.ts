import { Post, ProviderContext } from "../types";

export const DEFAULT_BASE_URL = "https://hstream.moe";

export async function resolveBaseUrl(providerContext: ProviderContext): Promise<string> {
  try {
    const override = await providerContext.kvStore?.get<string>("baseUrlOverride");
    if (override && override.trim().length > 0) {
      return override.trim().replace(/\/+$/, "");
    }
  } catch {}
  return DEFAULT_BASE_URL;
}

function parsePostsFromHtml(html: string, baseUrl: string, cheerio: any): Post[] {
  const $ = cheerio.load(html);
  const posts: Post[] = [];
  const seen = new Set<string>();

  $("a[href*='/hentai/']").each((_: number, el: any) => {
    const href = $(el).attr("href") || "";
    if (!/\/hentai\/[a-z0-9-]+/i.test(href)) return;

    const fullLink = href.startsWith("http")
      ? href
      : `${baseUrl}${href.startsWith("/") ? "" : "/"}${href}`;
    if (seen.has(fullLink)) return;

    const imgEl = $(el).find("img").first();
    let image = imgEl.attr("data-src") || imgEl.attr("src") || "";
    if (image && !image.startsWith("http")) {
      image = `${baseUrl}${image.startsWith("/") ? "" : "/"}${image}`;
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
          .replace(/\b\w/g, (c: string) => c.toUpperCase()) || "Video";
    }

    seen.add(fullLink);
    posts.push({
      title,
      link: fullLink,
      image,
    });
  });

  return posts;
}

async function fetchHtml(
  url: string,
  baseUrl: string,
  providerContext: ProviderContext,
  signal?: AbortSignal
): Promise<string> {
  const ua =
    providerContext.commonHeaders?.["User-Agent"] ||
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

  try {
    const res = await providerContext.axios.get(url, {
      headers: {
        ...providerContext.commonHeaders,
        "User-Agent": ua,
        Referer: `${baseUrl}/`,
      },
      timeout: 15000,
      signal,
      validateStatus: (s: number) => s < 500,
    });
    if (res.status === 200 && typeof res.data === "string" && res.data.includes("/hentai/")) {
      return res.data;
    }
  } catch (e: any) {
    if (e.name === "CanceledError" || e.name === "AbortError") throw e;
  }

  if (providerContext.openWebView) {
    try {
      const wv = await providerContext.openWebView(url, {
        title: "Loading HStream...",
        timeoutMs: 30000,
      });
      if (typeof wv?.data === "string") {
        return wv.data;
      }
    } catch {}
  }

  return "";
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
    const path = filter && filter.length > 0 ? filter : "/search?order=recently-uploaded";
    const sep = path.includes("?") ? "&" : "?";
    const targetUrl = path.startsWith("http")
      ? `${path}${sep}page=${currentPage}`
      : `${baseUrl}${path.startsWith("/") ? "" : "/"}${path}${sep}page=${currentPage}`;

    const html = await fetchHtml(targetUrl, baseUrl, providerContext, signal);
    if (!html) return [];
    return parsePostsFromHtml(html, baseUrl, providerContext.cheerio);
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
    const query = (searchQuery || "").trim();

    if (!query) {
      return getPosts({
        filter: "/search?order=recently-uploaded",
        page: currentPage,
        providerValue,
        signal,
        providerContext,
      });
    }

    const searchUrl = `${baseUrl}/search?search=${encodeURIComponent(
      query
    )}&page=${currentPage}`;
    const html = await fetchHtml(searchUrl, baseUrl, providerContext, signal);
    if (!html) return [];
    return parsePostsFromHtml(html, baseUrl, providerContext.cheerio);
  } catch (err: any) {
    if (err.name === "CanceledError" || err.name === "AbortError") throw err;
    console.error(`[${providerValue}] getSearchPosts error:`, err.message || err);
    return [];
  }
};
