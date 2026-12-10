import { Info, Link, ProviderContext } from "../types";
import {
  extractSlug,
  getSearchDatabase,
  HENTAITV_BASE,
  HSTREAM_BASE,
  resolveBaseUrl,
  resolveHentaiTvImage,
  searchHentaiTv,
} from "./hanimeApi";

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function getBaseSlugPrefix(slug: string): string {
  return slug
    .replace(/(?:-season-\d+|-episode-\d+|-\d+)$/i, "")
    .trim();
}

function sortByEpisodeNumber<T extends { link: string; title: string }>(items: T[]): T[] {
  return items.sort((a, b) => {
    const numA = parseInt((a.link.match(/(\d+)$/) || [])[1] || "0", 10);
    const numB = parseInt((b.link.match(/(\d+)$/) || [])[1] || "0", 10);
    if (numA && numB && numA !== numB) return numA - numB;
    return a.title.localeCompare(b.title);
  });
}

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  try {
    const baseUrl = await resolveBaseUrl(providerContext);
    const slug = extractSlug(link);
    const targetUrl = link.startsWith("http")
      ? link
      : `${baseUrl}${link.startsWith("/") ? "" : "/"}${link}`;

    // 0. If link is from hentai.tv fallback, resolve via hentai.tv search API
    const isHentaiTvUrl = targetUrl.includes("hentai.tv");
    if (isHentaiTvUrl) {
      const searchTerm = slug
        .replace(/-episode-\d+$/i, "")
        .replace(/-\d+$/i, "")
        .replace(/-/g, " ")
        .trim();
      const videos = await searchHentaiTv(
        providerContext.axios,
        searchTerm || slug,
        undefined,
        providerContext.commonHeaders
      );
      const currentHtv =
        videos.find((v) => v.slug === slug) || videos[0];

      if (currentHtv) {
        const siblings = videos
          .filter((v) =>
            currentHtv.titleSlug
              ? v.titleSlug === currentHtv.titleSlug
              : v.slug === currentHtv.slug
          )
          .sort((a, b) => (a.ep || 1) - (b.ep || 1));

        const list = siblings.length > 0 ? siblings : [currentHtv];
        const isSeries = list.length > 1;
        return {
          title: currentHtv.title || slug.replace(/-/g, " "),
          synopsis: stripHtml(currentHtv.description || ""),
          image: resolveHentaiTvImage(
            currentHtv.cover || currentHtv.backdrop || currentHtv.thumb
          ),
          imdbId: currentHtv.slug || "hanime",
          type: isSeries ? "series" : "movie",
          linkList: [
            isSeries
              ? {
                  title: "Episodes",
                  directLinks: list.map((v) => ({
                    title: v.ep ? `Episode ${v.ep}` : v.title,
                    link: v.embedUrl || `${HENTAITV_BASE}/watch/${v.slug}`,
                    type: "series" as const,
                  })),
                }
              : {
                  title: "Full Video",
                  directLinks: [
                    {
                      title: currentHtv.title || "Play Video",
                      link:
                        currentHtv.embedUrl ||
                        `${HENTAITV_BASE}/watch/${currentHtv.slug}`,
                      type: "movie" as const,
                    },
                  ],
                },
          ],
        };
      }
    }

    // 1. Primary: lookup in search_hvs database (avoids Cloudflare 403 on hanime.tv HTML)
    const isHstreamUrl = targetUrl.includes("hstream.moe");
    const db = isHstreamUrl
      ? []
      : await getSearchDatabase(
          providerContext.axios,
          undefined,
          providerContext.commonHeaders
        );
    const current = db.find((item) => item.slug === slug);

    if (current) {
      const prefix = getBaseSlugPrefix(current.slug);
      const siblings =
        prefix.length >= 4
          ? db.filter(
              (item) =>
                item.slug === prefix ||
                item.slug.startsWith(`${prefix}-`)
            )
          : [current];

      const franchiseLinks = sortByEpisodeNumber(
        siblings.map((item) => ({
          title: item.name,
          link: `${baseUrl}/videos/hentai/${item.slug}`,
          type: (siblings.length > 1 ? "series" : "movie") as "series" | "movie",
        }))
      );

      const isSeries = franchiseLinks.length > 1;
      const linkList: Link[] = [
        isSeries
          ? {
              title: "Episodes / Franchise",
              directLinks: franchiseLinks,
            }
          : {
              title: "Full Video",
              directLinks: [
                {
                  title: current.name || "Play Video",
                  link: `${baseUrl}/videos/hentai/${current.slug}`,
                  type: "movie",
                },
              ],
            },
      ];

      return {
        title: current.name || slug.replace(/-/g, " "),
        synopsis: stripHtml(current.description || ""),
        image: current.poster_url || current.cover_url || "",
        imdbId: current.slug || "hanime",
        type: isSeries ? "series" : "movie",
        linkList,
      };
    }

    // 2. Fallback: scrape HTML (e.g. hstream.moe or unblocked hanime.tv mirror)
    const activeOrigin = isHstreamUrl ? HSTREAM_BASE : baseUrl;
    const res = await providerContext.axios.get(targetUrl, {
      headers: {
        ...providerContext.commonHeaders,
        Referer: `${activeOrigin}/`,
      },
      timeout: 15000,
    });

    const $ = providerContext.cheerio.load(res.data);

    let title =
      $("meta[property='og:title']").attr("content") ||
      $("h1").first().text().trim();
    title = title
      .replace(/\s*-\s*hanime\.tv\s*$/i, "")
      .replace(/\s*-\s*hstream\.moe\s*$/i, "")
      .replace(/^Watch\s+/i, "")
      .replace(/\s+Hentai Video.*$/i, "")
      .trim();
    if (!title) title = slug.replace(/-/g, " ");

    const synopsis =
      $("meta[property='og:description']").attr("content") ||
      $("meta[name='description']").attr("content") ||
      $(".description, .synopsis, p").first().text().trim() ||
      "";

    let image =
      $("meta[property='og:image']").attr("content") ||
      $("meta[name='twitter:image']").attr("content") ||
      $("img[src*='covers'], img[src*='posters']").first().attr("src") ||
      "";
    if (image && !image.startsWith("http")) {
      image = `${activeOrigin}${image.startsWith("/") ? "" : "/"}${image}`;
    }

    const franchiseLinks: { title: string; link: string; type?: "movie" | "series" }[] = [];
    const seenLinks = new Set<string>();

    const linkSelector = isHstreamUrl
      ? "a[href*='/hentai/']"
      : "a[href^='/videos/hentai/']";

    $(linkSelector).each((_: number, el: any) => {
      const href = $(el).attr("href");
      if (!href) return;
      if (isHstreamUrl && !/\/hentai\/[a-z0-9-]+-\d+$/i.test(href)) return;
      const fullHref = href.startsWith("http")
        ? href
        : `${activeOrigin}${href.startsWith("/") ? "" : "/"}${href}`;
      if (seenLinks.has(fullHref)) return;
      seenLinks.add(fullHref);

      const rawTitle =
        $(el).find("h3, .title, span").first().text().trim() ||
        $(el).attr("title") ||
        "";

      let cleanTitle = rawTitle
        .replace(/^Now Playing\s*/i, "")
        .replace(/^\d+:\d+\s+/, "");
      cleanTitle = cleanTitle.split(/\s+(?:[0-9\.]+[MK]?\s+views|·)/)[0].trim();
      cleanTitle = cleanTitle.replace(/\s+[A-Z][a-zA-Z0-9_\-]+$/, "").trim();
      if (!cleanTitle || cleanTitle.length < 2) {
        cleanTitle = href.split("/").pop()?.replace(/-/g, " ") || "Episode";
      }

      franchiseLinks.push({
        title: cleanTitle,
        link: fullHref,
        type: "series",
      });
    });

    sortByEpisodeNumber(franchiseLinks);

    const isSeries = franchiseLinks.length > 1;
    const linkList: Link[] = isSeries
      ? [{ title: "Episodes / Franchise", directLinks: franchiseLinks }]
      : [
          {
            title: "Full Video",
            directLinks: [
              {
                title: title || "Play Video",
                link: targetUrl,
                type: "movie",
              },
            ],
          },
        ];

    return {
      title,
      synopsis,
      image,
      imdbId: slug || "hanime",
      type: isSeries ? "series" : "movie",
      linkList,
    };
  } catch (err: any) {
    console.error("[hanime] getMeta error:", err.message || err);
    return {
      title: "Error Loading Metadata",
      synopsis: "",
      image: "",
      imdbId: "hanime",
      type: "movie",
      linkList: [],
    };
  }
};
