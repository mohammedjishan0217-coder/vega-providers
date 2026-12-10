import { Info, Link, ProviderContext } from "../types";
import { resolveBaseUrl } from "./posts";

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
    const targetUrl = link.startsWith("http")
      ? link
      : `${baseUrl}${link.startsWith("/") ? "" : "/"}${link}`;
    const slug = targetUrl.split("?")[0].replace(/\/+$/, "").split("/").pop() || "hstream";

    const ua =
      providerContext.commonHeaders?.["User-Agent"] ||
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    let html = "";
    try {
      const res = await providerContext.axios.get(targetUrl, {
        headers: {
          ...providerContext.commonHeaders,
          "User-Agent": ua,
          Referer: `${baseUrl}/`,
        },
        timeout: 15000,
      });
      if (typeof res?.data === "string") html = res.data;
    } catch {}

    if (!html && providerContext.openWebView) {
      try {
        const wv = await providerContext.openWebView(targetUrl, {
          title: "Loading HStream Info...",
          timeoutMs: 30000,
        });
        if (typeof wv?.data === "string") html = wv.data;
      } catch {}
    }

    if (!html) {
      return {
        title: slug.replace(/-/g, " "),
        synopsis: "",
        image: "",
        imdbId: slug,
        type: "movie",
        linkList: [
          {
            title: "Full Video",
            directLinks: [{ title: "Play Video", link: targetUrl, type: "movie" }],
          },
        ],
      };
    }

    const $ = providerContext.cheerio.load(html);

    let title =
      $("meta[property='og:title']").attr("content") ||
      $("h1").first().text().trim() ||
      "";
    title = title
      .replace(/\s*-\s*hstream\.moe\s*$/i, "")
      .replace(/^Watch\s+/i, "")
      .replace(/\s+Hentai.*$/i, "")
      .trim();
    if (!title) title = slug.replace(/-/g, " ");

    const synopsis =
      $("meta[property='og:description']").attr("content") ||
      $("meta[name='description']").attr("content") ||
      $(".description, .synopsis, p.text-gray-300, p").first().text().trim() ||
      "";

    let image =
      $("meta[property='og:image']").attr("content") ||
      $("meta[name='twitter:image']").attr("content") ||
      $("img[src*='cover'], img[src*='poster'], img[src*='hentai']").first().attr("src") ||
      "";
    if (image && !image.startsWith("http")) {
      image = `${baseUrl}${image.startsWith("/") ? "" : "/"}${image}`;
    }

    const basePrefix = slug.replace(/-\d+$/, "");
    const epLinks: { title: string; link: string; type: "series" | "movie" }[] = [];
    const seen = new Set<string>();

    $("a[href*='/hentai/']").each((_: number, el: any) => {
      const href = $(el).attr("href") || "";
      if (!/\/hentai\/[a-z0-9-]+-\d+$/i.test(href)) return;
      const fullHref = href.startsWith("http")
        ? href
        : `${baseUrl}${href.startsWith("/") ? "" : "/"}${href}`;
      if (basePrefix.length >= 3 && !fullHref.toLowerCase().includes(basePrefix.toLowerCase())) {
        return;
      }
      if (seen.has(fullHref)) return;
      seen.add(fullHref);

      const epNum = fullHref.match(/-(\d+)$/)?.[1];
      const epTitle =
        $(el).find("h3, .title, span").first().text().trim() ||
        (epNum ? `Episode ${epNum}` : "Episode");

      epLinks.push({
        title: epTitle.replace(/\s+/g, " ").trim(),
        link: fullHref,
        type: "series",
      });
    });

    if (!seen.has(targetUrl)) {
      const epNum = targetUrl.match(/-(\d+)$/)?.[1];
      epLinks.push({
        title: epNum ? `Episode ${epNum}` : title,
        link: targetUrl,
        type: epLinks.length > 0 ? "series" : "movie",
      });
    }

    sortByEpisodeNumber(epLinks);
    const isSeries = epLinks.length > 1;
    const linkList: Link[] = isSeries
      ? [{ title: "Episodes", directLinks: epLinks }]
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
      imdbId: slug,
      type: isSeries ? "series" : "movie",
      linkList,
    };
  } catch (err: any) {
    console.error("[hstream] getMeta error:", err.message || err);
    return {
      title: "Error Loading Metadata",
      synopsis: "",
      image: "",
      imdbId: "hstream",
      type: "movie",
      linkList: [],
    };
  }
};
