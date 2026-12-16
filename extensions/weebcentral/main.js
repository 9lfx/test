// Weeb Central for Hoshi
// Port of keiyoushi WeebCentral (Mihon).

const BASE = "https://weebcentral.com";
const LIMIT = 32; // the site's `limit` param is ignored and always returns 32

const IMG_HEADERS = {
    Referer: `${BASE}/`,
    Origin: BASE,
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

const EXCLUDED_CHARS = /[!#:(),-]/g;
const SEASON_RE = /(Season|S)\s*\d+/i;

const TAGS = [
    "Action", "Adult", "Adventure", "Comedy", "Doujinshi", "Drama", "Ecchi", "Fantasy",
    "Gender Bender", "Harem", "Hentai", "Historical", "Horror", "Isekai", "Josei", "Lolicon",
    "Martial Arts", "Mature", "Mecha", "Mystery", "Psychological", "Romance", "School Life",
    "Sci-fi", "Seinen", "Shotacon", "Shoujo", "Shoujo Ai", "Shounen", "Shounen Ai",
    "Slice of Life", "Smut", "Sports", "Supernatural", "Tragedy", "Yaoi", "Yuri", "Other",
];

/* ---------- helpers ---------- */

const sleep = ms => new Promise(r => setTimeout(r, ms));

// the original rate limited to 1 request / 2s; back off on 429
async function fetchRetry(url, options) {
    let res = await fetch(url, options);
    for (let i = 0; i < 3 && res.status === 429; i++) {
        await sleep(2000);
        res = await fetch(url, options);
    }
    return res;
}

async function getDoc(url) {
    const res = await fetchRetry(url, {});
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return parseHTML(await res.text());
}

function absUrl(u) {
    if (!u) return "";
    try { return new URL(u, BASE).href; } catch (e) { return u; }
}

function all(ctx, sel) {
    const r = typeof ctx === "function" ? ctx(sel) : ctx.find(sel);
    return Array.from(r || []);
}
function first(ctx, sel) { return all(ctx, sel)[0] || null; }

function qs(pairs) {
    return pairs
        .filter(([, v]) => v !== undefined && v !== null && v !== "")
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
        .join("&");
}

function sourceImg(el) {
    const s = first(el, "source");
    const ss = s && s.attr("srcset");
    if (ss && ss.trim()) return absUrl(ss.trim().split(/\s+/)[0].replace("small", "normal"));
    const img = first(el, "img");
    const src = img && img.attr("src");
    return src ? absUrl(src) : null;
}

// "/series/<ID>/<slug>" -> "<ID>/<slug>"
function seriesIdFromHref(href) {
    const parts = absUrl(href).replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0].split("/").filter(Boolean);
    return parts.length >= 2 && parts[0] === "series" ? parts.slice(1, 3).join("/") : null;
}

// jsoup's `li:has(strong:contains(X))`, done by hand (the sandbox selector engine may lack :has/:contains)
function lisByLabel(scope, labels) {
    const out = [];
    for (const li of all(scope, "li")) {
        const st = first(li, "strong");
        const t = st ? st.text() : "";
        if (labels.some(l => t.includes(l))) out.push(li);
    }
    return out;
}

function toId(v) {
    const n = parseInt(v, 10);
    return isNaN(n) ? null : n;
}

function parseChapterNumber(name) {
    const m = /chapter\s*(\d+(?:\.\d+)?)/i.exec(name);
    return m ? parseFloat(m[1]) : null;
}

function nonEmpty(v) {
    return v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0);
}

/* ---------- extension ---------- */

class WeebCentral extends Manga {
    async getFilters() {
        const any = [
            { label: "Any", value: "Any" },
            { label: "True", value: "True" },
            { label: "False", value: "False" },
        ];
        const opts = list => list.map(x => ({ label: x, value: x }));
        return {
            sort: {
                label: "Sort",
                type: "select",
                options: opts(["Best Match", "Alphabet", "Popularity", "Subscribers", "Recently Added", "Latest Updates"]),
            },
            order: { label: "Sort Order", type: "select", options: opts(["Descending", "Ascending"]) },
            official: { label: "Official Translation", type: "select", options: any },
            anime: { label: "Anime Adaptation", type: "select", options: any },
            adult: { label: "Adult Content", type: "select", options: any },
            status: { label: "Series Status", type: "multiselect", options: opts(["Ongoing", "Complete", "Hiatus", "Canceled"]) },
            type: { label: "Series Type", type: "multiselect", options: opts(["Manga", "Manhwa", "Manhua", "OEL"]) },
            tags: { label: "Tags", type: "multiselect", options: opts(TAGS) },
        };
    }

    async search(query, filters, page) {
        page = Math.max(1, page | 0); // Hoshi's search pages start at 1, like the site's
        filters = filters || {};
        const text = (query || "").replace(EXCLUDED_CHARS, " ").trim();

        // "Best Match" means nothing without text, so browse by popularity instead
        let sort = filters.sort || "Best Match";
        if (sort === "Best Match" && !text) sort = "Popularity";

        const pairs = [
            ["text", text],
            ["sort", sort],
            ["order", filters.order || "Descending"],
            ["official", filters.official || "Any"],
            ["anime", filters.anime || "Any"],
            ["adult", filters.adult || "Any"],
        ];
        const multi = (key, v) => (Array.isArray(v) ? v : []).forEach(x => pairs.push([key, x]));
        multi("included_status", filters.status);
        multi("included_type", filters.type);
        multi("included_tag", filters.tags);
        pairs.push(["limit", LIMIT]);
        pairs.push(["offset", (page - 1) * LIMIT]);
        pairs.push(["display_mode", "Full Display"]);

        const $ = await getDoc(`${BASE}/search/data?${qs(pairs)}`);

        const results = [];
        for (const a of all($, "article > section > a")) {
            const href = a.attr("href");
            const id = href ? seriesIdFromHref(href) : null;
            if (!id) continue;
            const titleEl = first(a, "div:not([class]):last-child");
            const img = first(a, "img");
            const title = (titleEl ? titleEl.text() : (img && img.attr("alt")) || a.text()).trim();
            if (!title) continue;
            results.push({
                id,
                title,
                image: sourceImg(a),
                url: `${BASE}/series/${id}`,
                nsfw: false,
            });
        }
        return results;
    }

    async getMetadata(id) {
        const $ = await getDoc(`${BASE}/series/${id}`);
        const sections = all($, "section[x-data] > section");
        const s0 = sections[0], s1 = sections[1];
        if (!s0 || !s1) throw new Error("Unexpected page layout (blocked or changed?)");

        // --- first section: cover, author, tags/type, status
        const image = sourceImg(s0);
        const authorLi = lisByLabel(s0, ["Author"])[0];
        const authors = authorLi ? all(authorLi, "a").map(a => a.text().trim()).filter(Boolean) : [];
        const genres = [];
        for (const li of lisByLabel(s0, ["Tag", "Type"])) {
            for (const a of all(li, "a")) {
                const t = a.text().trim();
                if (t) genres.push(t);
            }
        }
        const statusLi = lisByLabel(s0, ["Status"])[0];
        const statusA = statusLi ? first(statusLi, "a") : null;
        const status = statusA ? statusA.text().trim() : "";

        // --- second section: title, description, related, alt names
        const h1 = first(s1, "h1");
        const title = h1 ? h1.text().trim() : "";

        const parts = [];
        if (status) parts.push(`**Status**: ${status}`);
        if (authors.length) parts.push(`**Author**: ${authors.join(", ")}`);

        const descLi = lisByLabel(s1, ["Description"])[0];
        const descP = descLi ? first(descLi, "p") : null;
        if (descP) parts.push(descP.text().trim().replace("NOTE: ", "\n\nNOTE: "));

        const relLi = lisByLabel(s1, ["Related Series"])[0];
        const related = relLi ? all(relLi, "li") : [];
        if (related.length) {
            const lines = related.map(li => {
                const a = first(li, "a");
                const span = first(li, "span");
                if (!a) return null;
                const rel = span ? span.text().trim() : "";
                return `- ${a.text().trim()}${rel ? " (" + rel + ")" : ""}`;
            }).filter(Boolean);
            if (lines.length) parts.push("**Related series**:\n" + lines.join("\n"));
        }

        const altLi = lisByLabel(s1, ["Associated Name"])[0];
        const alts = altLi ? all(altLi, "li").map(li => li.text().trim()).filter(Boolean) : [];
        if (alts.length) parts.push("**Associated names**:\n" + alts.map(t => `- ${t}`).join("\n"));

        // --- trackers (searched in the whole document, like the original)
        let anilist = null, mal = null;
        const trackLi = lisByLabel($, ["Track"])[0];
        const trackers = [];
        if (trackLi) {
            for (const span of all(trackLi, "span[data-tip]")) {
                const a = first(span, "a");
                const href = a ? absUrl(a.attr("href")) : "";
                if (!href) continue;
                trackers.push(`- [${span.attr("data-tip")}](${href})`);
                let m;
                if ((m = /myanimelist\.net\/manga\/(\d+)/i.exec(href))) mal = m[1];
                if ((m = /anilist\.co\/manga\/(\d+)/i.exec(href))) anilist = m[1];
            }
        }
        if (trackers.length) parts.push("**Trackers**:\n" + trackers.join("\n"));

        return {
            title,
            synopsis: parts.join("\n\n") || null,
            image,
            eps_or_chapters: null,
            rating: null,
            year: null,
            genres,
            nsfw: genres.includes("Adult") || genres.includes("Hentai"),
            // numbers, not strings: core calls Value::to_string() on these
            anilist_id: toId(anilist),
            mal_id: toId(mal),
            external_ids: {},
        };
    }

    async findChapters(contentId) {
        const seriesId = String(contentId).split("/")[0];
        const $ = await getDoc(`${BASE}/series/${seriesId}/full-chapter-list`);

        // the list is newest first
        const items = all($, "div[x-data] > a");
        const n = items.length;

        const out = [];
        items.forEach((a, i) => {
            const href = a.attr("href");
            if (!href) return;
            const id = href.split(/[?#]/)[0].split("/").filter(Boolean).pop();
            const nameEl = first(a, "span.flex > span");
            const name = (nameEl ? nameEl.text() : a.text()).trim();
            const official = all(a, "img").some(img => (img.attr("src") || "").toLowerCase().includes("official"));

            // series with seasons restart chapter numbering, so number them by position instead
            const number = SEASON_RE.test(name) ? n - i : parseChapterNumber(name);

            out.push({
                id,
                title: official ? `${name} [Official]` : name,
                number,
                index: n - 1 - i,
            });
        });
        return out.reverse(); // oldest first
    }

    async findChapterPages(chapterId) {
        const url = `${BASE}/chapters/${chapterId}/images?is_prev=False&reading_style=long_strip`;
        const $ = await getDoc(url);
        return all($, "section[x-data*=scroll] > img")
            .map((img, i) => ({ url: absUrl(img.attr("src")), index: i, headers: IMG_HEADERS }))
            .filter(p => p.url);
    }
}