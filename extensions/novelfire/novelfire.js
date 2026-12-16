// NovelFire extension — your earlier version, updated with the fixes from the LNReader plugin.
//
// Fixes over the old version:
//  - search: the old `ajax/searchLive` call ignored `page` (same results forever) and only
//    returned a few hits. Now uses the real `/search?keyword=&page=` listing, paginated.
//  - browsing: with no query it uses `/search-adv` with filters (genre, language, status,
//    chapters, rating, sort), like the LNReader plugin.
//  - chapters: the old code asked for 1000 chapters max and numbered ids by position
//    (i+1), which breaks when numbers have gaps. Now loads ALL chapters, uses the real
//    chapter number (n_sort) for the id, retries when the site rate-limits, and falls back
//    to scraping `/chapters?page=N` if the ajax endpoint is gone.
//  - post_id comes from the book page (#novel-report) instead of fetching chapter-1.
//  - chapter text: follows the mirror redirect page, strips the site's custom ad tags
//    (<nf...>), scripts, iframes, <ins> and nf-ads blocks, and fails loudly when empty.
//  - Cloudflare challenge pages are detected instead of being parsed as content.

const BASE_URL = "https://novelfire.net";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BROWSER_HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64; rv:147.0) Gecko/20100101 Firefox/147.0",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Upgrade-Insecure-Requests": "1",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-User": "?1",
};

const FILTER_OPTIONS = {
    "language": [
        {
            "label": "Chinese Novel",
            "value": "1"
        },
        {
            "label": "Japanese Novel",
            "value": "3"
        },
        {
            "label": "English Novel",
            "value": "4"
        }
    ],
    "genre_operator": [
        {
            "label": "AND",
            "value": "and"
        },
        {
            "label": "OR",
            "value": "or"
        },
        {
            "label": "EXCLUDE",
            "value": "exclude"
        }
    ],
    "genres": [
        {
            "label": "Action",
            "value": "3"
        },
        {
            "label": "Adult",
            "value": "28"
        },
        {
            "label": "Adventure",
            "value": "4"
        },
        {
            "label": "Anime",
            "value": "46"
        },
        {
            "label": "Arts",
            "value": "47"
        },
        {
            "label": "Comedy",
            "value": "5"
        },
        {
            "label": "Drama",
            "value": "24"
        },
        {
            "label": "Eastern",
            "value": "44"
        },
        {
            "label": "Ecchi",
            "value": "26"
        },
        {
            "label": "Fan-fiction",
            "value": "48"
        },
        {
            "label": "Fantasy",
            "value": "6"
        },
        {
            "label": "Game",
            "value": "19"
        },
        {
            "label": "Gender Bender",
            "value": "25"
        },
        {
            "label": "Harem",
            "value": "7"
        },
        {
            "label": "Historical",
            "value": "12"
        },
        {
            "label": "Horror",
            "value": "37"
        },
        {
            "label": "Isekai",
            "value": "49"
        },
        {
            "label": "Josei",
            "value": "2"
        },
        {
            "label": "Lgbt+",
            "value": "45"
        },
        {
            "label": "Magic",
            "value": "50"
        },
        {
            "label": "Magical realism",
            "value": "51"
        },
        {
            "label": "Manhua",
            "value": "52"
        },
        {
            "label": "Martial Arts",
            "value": "15"
        },
        {
            "label": "Mature",
            "value": "8"
        },
        {
            "label": "Mecha",
            "value": "34"
        },
        {
            "label": "Military",
            "value": "53"
        },
        {
            "label": "Modern life",
            "value": "54"
        },
        {
            "label": "Movies",
            "value": "55"
        },
        {
            "label": "Mystery",
            "value": "16"
        },
        {
            "label": "Other",
            "value": "64"
        },
        {
            "label": "Psychological",
            "value": "9"
        },
        {
            "label": "Realistic fiction",
            "value": "56"
        },
        {
            "label": "Reincarnation",
            "value": "43"
        },
        {
            "label": "Romance",
            "value": "1"
        },
        {
            "label": "School Life",
            "value": "21"
        },
        {
            "label": "Sci-fi",
            "value": "20"
        },
        {
            "label": "Seinen",
            "value": "10"
        },
        {
            "label": "Shoujo",
            "value": "38"
        },
        {
            "label": "Shoujo ai",
            "value": "57"
        },
        {
            "label": "Shounen",
            "value": "17"
        },
        {
            "label": "Shounen Ai",
            "value": "39"
        },
        {
            "label": "Slice of Life",
            "value": "13"
        },
        {
            "label": "Smut",
            "value": "29"
        },
        {
            "label": "Sports",
            "value": "42"
        },
        {
            "label": "Supernatural",
            "value": "18"
        },
        {
            "label": "System",
            "value": "58"
        },
        {
            "label": "Tragedy",
            "value": "32"
        },
        {
            "label": "Urban",
            "value": "63"
        },
        {
            "label": "Urban life",
            "value": "59"
        },
        {
            "label": "Video games",
            "value": "60"
        },
        {
            "label": "War",
            "value": "61"
        },
        {
            "label": "Wuxia",
            "value": "31"
        },
        {
            "label": "Xianxia",
            "value": "23"
        },
        {
            "label": "Xuanhuan",
            "value": "22"
        },
        {
            "label": "Yaoi",
            "value": "14"
        },
        {
            "label": "Yuri",
            "value": "62"
        }
    ],
    "chapters": [
        {
            "label": "All",
            "value": "0"
        },
        {
            "label": "<50",
            "value": "1,49"
        },
        {
            "label": "50-100",
            "value": "50,100"
        },
        {
            "label": "100-200",
            "value": "100,200"
        },
        {
            "label": "200-500",
            "value": "200,500"
        },
        {
            "label": "500-1000",
            "value": "500,1000"
        },
        {
            "label": ">1000",
            "value": "1001,1000000"
        }
    ],
    "rating_operator": [
        {
            "label": "min",
            "value": "min"
        },
        {
            "label": "max",
            "value": "max"
        }
    ],
    "rating": [
        {
            "label": "none",
            "value": "0"
        },
        {
            "label": "1",
            "value": "1"
        },
        {
            "label": "2",
            "value": "2"
        },
        {
            "label": "3",
            "value": "3"
        },
        {
            "label": "4",
            "value": "4"
        },
        {
            "label": "5",
            "value": "5"
        }
    ],
    "status": [
        {
            "label": "All",
            "value": "-1"
        },
        {
            "label": "Completed",
            "value": "1"
        },
        {
            "label": "Ongoing",
            "value": "0"
        }
    ],
    "sort": [
        {
            "label": "Last Updated (Newest)",
            "value": "date"
        },
        {
            "label": "Rank (Top)",
            "value": "rank-top"
        },
        {
            "label": "Rating Score (Top)",
            "value": "rating-score-top"
        },
        {
            "label": "Review Count (Most)",
            "value": "review"
        },
        {
            "label": "Comment Count (Most)",
            "value": "comment"
        },
        {
            "label": "Bookmark Count (Most)",
            "value": "bookmark"
        },
        {
            "label": "Today Views (Most)",
            "value": "today-view"
        },
        {
            "label": "Monthly Views (Most)",
            "value": "monthly-view"
        },
        {
            "label": "Total Views (Most)",
            "value": "total-view"
        },
        {
            "label": "Chapter Count (Most)",
            "value": "chapter-count-most"
        },
        {
            "label": "Title (A>Z)",
            "value": "abc"
        },
        {
            "label": "Title (Z>A)",
            "value": "cba"
        }
    ]
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function toArray(list) {
    if (!list) return [];
    if (Array.isArray(list)) return list;
    try { const a = Array.from(list); if (a.length || list.length === 0) return a; } catch (e) {}
    if (typeof list.length === "number") { const o = []; for (let i = 0; i < list.length; i++) o.push(list[i]); return o; }
    return [list];
}

// `el.find(sel)` returns a list of elements in this sandbox: take the first one.
function sub(el, sel) {
    if (!el || typeof el.find !== "function") return null;
    try {
        return toArray(el.find(sel))[0] || null;
    } catch (e) {
        return null;
    }
}

function absUrl(u) {
    if (!u) return "";
    try { return new URL(u, BASE_URL).href; } catch (e) { return ""; }
}

const ENTITY_MAP = { amp: "&", lt: "<", gt: ">", quot: '"', "#039": "'", apos: "'", nbsp: " " };
function decodeEntities(str) {
    return (str || "").replace(/&(#\d+|#x[0-9a-f]+|[a-z0-9]+);/gi, (m, code) => {
        if (code[0] === "#") {
            const cp = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
            return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
        }
        return ENTITY_MAP[code] ?? m;
    });
}

function plainText(html) {
    return decodeEntities((html || "").replace(/<[^>]+>/g, "")).replace(/[​-‍﻿]/g, "").trim();
}

async function bodyOf(r) {
    if (typeof r === "string") return r;
    if (!r) return "";
    for (const k of ["body", "html", "content", "text"]) if (typeof r[k] === "string" && r[k]) return r[k];
    if (typeof r.text === "function") { try { return await r.text(); } catch (e) {} }
    console.log("[novelfire] headless result had no body field; keys:", Object.keys(r));
    return "";
}

const CHALLENGE_RE = /<title>[^<]*(Just a moment|Cloudflare|Attention Required)/i;

// Browser-like headers on every request (the site answers 403 without them). If it still
// refuses (403/503), retry once through the headless browser.
async function fetchHtml(url, headers = {}) {
    const h = { ...BROWSER_HEADERS, Referer: `${BASE_URL}/`, ...headers };
    let status = -1;

    // Retry loop for rate-limiting (HTTP 429 / 503)
    for (let attempt = 0; attempt < 4; attempt++) {
        try {
            const res = await fetch(url, { headers: h });
            if (res.ok) {
                const html = await res.text();
                if (!CHALLENGE_RE.test(html)) return html;
                status = 403;
            } else {
                status = res.status;
            }
        } catch (e) {
            // Network-level error, fall through to retry or headless fallback
        }

        // If rate-limited, wait longer with each attempt (exponential backoff)
        if (status === 429 || status === 503) {
            const delay = 3000 * Math.pow(2, attempt); // 3s, 6s, 12s...
            console.log(`[novelfire] Rate limited (${status}) on ${url}. Retrying in ${delay}ms (attempt ${attempt + 1}/4)...`);
            await sleep(delay);
            continue;
        }
        break;
    }

    // Fallback to headless browser if standard fetch is blocked or failed
    if ((status === 403 || status === 503 || status === 429 || status === -1) && typeof headless !== "undefined" && headless.available) {
        console.log(`[novelfire] fetch blocked (${status}) for ${url}, using headless`);
        let html = await bodyOf(await headless.fetch(url, { waitFor: "dom_ready", timeoutMs: 20000 }));
        if (!html || CHALLENGE_RE.test(html)) {
            html = await bodyOf(await headless.fetch(url, { waitFor: "network_idle", timeoutMs: 20000 }));
        }
        if (html && !CHALLENGE_RE.test(html)) return html;
    }

    throw new Error(`HTTP ${status} on ${url}`);
}

// "/book/some-slug" or "https://novelfire.net/book/some-slug/chapter-1" -> "some-slug"
function slugFromHref(href) {
    const parts = absUrl(href).replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0].split("/").filter(Boolean);
    const i = parts.indexOf("book");
    return i >= 0 && parts[i + 1] ? parts[i + 1] : null;
}

function parseNovelItems($, selector) {
    const seen = new Set();
    const out = [];
    for (const el of toArray($(selector))) {
        const a = sub(el, "a");
        const h4a = sub(el, "h4 a");
        const href = (a && a.attr("href")) || (h4a && h4a.attr("href"));
        const slug = slugFromHref(href);
        if (!slug || seen.has(slug)) continue;
        seen.add(slug);

        const h4 = sub(el, "h4");
        const title = ((a && a.attr("title")) || (h4 && h4.text()) || slug).trim();

        const img = sub(el, ".novel-cover > img") || sub(el, ".novel-cover img");
        const src = img && (img.attr("data-src") || img.attr("src"));

        out.push({ id: slug, title: decodeEntities(title), image: src ? absUrl(src) : null, url: `${BASE_URL}/book/${slug}` });
    }
    return out;
}

// ─── Extension ───────────────────────────────────────────────────────────────

class NovelFireExtension extends Novel {

    // ── Filters ──────────────────────────────────────────────────────────────────

    async getFilters() {
        const F = FILTER_OPTIONS;
        return {
            sort: { label: "Sort results by (ignored with text search)", type: "select", options: F.sort },
            language: { label: "Language", type: "multiselect", options: F.language },
            genre_operator: { label: "Genres (And/Or/Exclude)", type: "select", options: F.genre_operator },
            genres: { label: "Genres", type: "multiselect", options: F.genres },
            chapters: { label: "Chapters", type: "select", options: F.chapters },
            rating_operator: { label: "Rating (Min/Max)", type: "select", options: F.rating_operator },
            rating: { label: "Rating", type: "select", options: F.rating },
            status: { label: "Translation status", type: "select", options: F.status },
        };
    }

    // ── Search ────────────────────────────────────────────────────────────────────

    async search(query, filters, page) {
        const n = Math.max(1, page | 0); // Hoshi's pages start at 1, like the site's
        try {
            if (query && query.trim()) {
                try {
                    const url = `${BASE_URL}/search?keyword=${encodeURIComponent(query.trim())}&page=${n}`;
                    return parseNovelItems(parseHTML(await fetchHtml(url)), ".novel-list.chapters .novel-item");
                } catch (e) {
                    console.log("[novelfire] html search failed, trying live search:", e?.message);
                    if (n > 1) return []; // the live endpoint has no pagination
                    return await this.liveSearch(query.trim());
                }
            }

            const f = filters || {};
            const p = new URLSearchParams();
            for (const l of Array.isArray(f.language) ? f.language : []) p.append("country_id[]", l);
            p.append("ctgcon", f.genre_operator || "and");
            for (const g of Array.isArray(f.genres) ? f.genres : []) p.append("categories[]", g);
            p.append("totalchapter", f.chapters || "0");
            p.append("ratcon", f.rating_operator || "min");
            p.append("rating", f.rating || "0");
            p.append("status", f.status || "-1");
            p.append("sort", f.sort || "date");
            p.append("tagcon", "and");
            p.append("page", String(n));

            return parseNovelItems(parseHTML(await fetchHtml(`${BASE_URL}/search-adv?${p.toString()}`)), ".novel-item");
        } catch (e) {
            console.log("[novelfire] search failed:", e?.message);
            return [];
        }
    }

    // The endpoint the first version used: no pagination and few hits, but it answers without
    // browser headers, so it is kept as a fallback.
    async liveSearch(query) {
        const res = await fetch(`${BASE_URL}/ajax/searchLive?keyword=${encodeURIComponent(query)}&type=title`, {
            headers: { "Accept": "*/*", "X-Requested-With": "XMLHttpRequest", "Referer": `${BASE_URL}/home` },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status} on live search`);
        const data = await res.json();
        return (data.data || []).map((item) => ({
            id: item.slug,
            title: decodeEntities(item.title),
            image: item.image ? absUrl(item.image) : null,
            url: `${BASE_URL}/book/${item.slug}`,
        }));
    }

    // ── Metadata ──────────────────────────────────────────────────────────────────

    async getMetadata(id) {
        const html = await fetchHtml(`${BASE_URL}/book/${id}`);
        const $ = parseHTML(html);

        const title = ($(".novel-title").text() || $('h1[itemprop="name"]').text() || "").trim() || null;

        const metaDesc = $('meta[itemprop="description"]').attr("content") || null;
        const paras = toArray($(".summary .content p")).map((p) => p.text().trim()).filter(Boolean);
        const synopsis = paras.length ? paras.join("\n\n") : (($(".summary .content").text() || "").trim() || metaDesc);

        const img = sub($, "figure.cover img") || sub($, ".cover > img");
        let image = null;
        try {
            const el = toArray($(".cover > img"))[0] || toArray($("figure.cover img"))[0] || toArray($("img.cover"))[0];
            image = el ? (el.attr("data-src") || el.attr("src")) : null;
        } catch (e) { /* ignore */ }
        image = image ? absUrl(image) : (img && img.attr && img.attr("src") ? absUrl(img.attr("src")) : null);

        const genres = toArray($(".categories .property-item"))
            .map((el) => (el.attr("title") || el.text()).trim())
            .filter(Boolean);

        // total chapters: the book-open icon in the header stats, else the "latest chapter" box
        let chapters = null;
        const stat = /icon-book-open[^>]*>\s*<\/i>\s*([\d,]+)/i.exec(html) || /icon-book-open[\s\S]{0,200}?>\s*([\d,]+)\s*</i.exec(html);
        if (stat) chapters = parseInt(stat[1].replace(/,/g, ""), 10);
        if (!chapters) {
            const m = ($(".chapter-latest-container .latest").text() || "").match(/Chapter\s+(\d+)/i);
            if (m) chapters = Number(m[1]);
        }

        return {
            title,
            synopsis,
            image,
            eps_or_chapters: chapters || null,
            rating: null,
            year: null,
            genres,
            nsfw: false,
            anilist_id: null,
            mal_id: null,
            external_ids: {},
        };
    }

    // ── Chapters ──────────────────────────────────────────────────────────────────

    async findChapters(contentId) {
        const bookUrl = `${BASE_URL}/book/${contentId}`;
        const html = await fetchHtml(bookUrl);
        const $ = parseHTML(html);

        let postId = $("#novel-report").attr("report-post_id") || null;
        if (!postId) postId = (/report-post_id=["'](\d+)["']/.exec(html) || /post_id\s*=\s*parseInt\("(\d+)"\)/.exec(html) || [])[1] || null;

        let list = [];
        if (postId) {
            try {
                list = await this.chaptersFromAjax(postId, bookUrl);
            } catch (e) {
                console.log("[novelfire] chapter ajax failed, falling back to scraping:", e?.message);
            }
        }
        if (!list.length) list = await this.chaptersFromPages(contentId);
        if (!list.length) throw new Error("No chapters found");

        list.sort((a, b) => a.num - b.num);
        return list.map((c, i) => ({
            id: `${BASE_URL}/book/${contentId}/chapter-${c.num}`,
            title: c.title,
            number: c.num,
            index: i,
        }));
    }

    async chaptersFromAjax(postId, referer) {
        const params = new URLSearchParams({
            draw: "1",
            "columns[0][data]": "n_sort",
            "columns[0][name]": "cmm_posts_detail.n_sort",
            "columns[0][searchable]": "true",
            "columns[0][orderable]": "true",
            "columns[0][search][value]": "",
            "columns[0][search][regex]": "false",
            "columns[1][data]": "bookmark_created_at",
            "columns[1][name]": "bookmark_chapters.created_at",
            "columns[1][searchable]": "false",
            "columns[1][orderable]": "true",
            "columns[1][search][value]": "",
            "columns[1][search][regex]": "false",
            "order[0][column]": "0",
            "order[0][dir]": "asc",
            "order[0][name]": "cmm_posts_detail.n_sort",
            start: "0",
            length: "-1", // all chapters in one go
            "search[value]": "",
            "search[regex]": "false",
            post_id: String(postId),
            only_bookmark: "false",
            _: String(Date.now()),
        });
        const url = `${BASE_URL}/ajax/listChapterDataAjax?${params.toString()}`;
        const headers = {
            "Accept": "application/json, text/javascript, */*; q=0.01",
            "X-Requested-With": "XMLHttpRequest",
            "Referer": referer,
        };

        // the site rate-limits; back off and retry
        let body = "";
        for (let attempt = 0; attempt < 6; attempt++) {
            const res = await fetch(url, { headers });
            body = await res.text();
            const limited = res.status === 429 || body.includes("You are being rate limited");
            if (!limited) {
                if (body.includes("Page Not Found 404")) throw new Error("ajax interface not found");
                break;
            }
            if (attempt === 5) throw new Error("Novel Fire is rate limiting requests");
            await sleep(3500);
        }

        const data = JSON.parse(body).data || [];
        const out = [];
        for (const c of data) {
            const title = plainText(c.title || c.slug || "");
            const num = Number(c.n_sort);
            if (title && !Number.isNaN(num)) out.push({ title, num });
        }
        return out;
    }

    // Fallback: scrape the paginated chapter list (path carries the number: .../chapter-N).
    async chaptersFromPages(slug) {
        const out = [];
        const seen = new Set();
        for (let page = 1; page <= 200; page++) {
            let html;
            try {
                html = await fetchHtml(`${BASE_URL}/book/${slug}/chapters?page=${page}`);
            } catch (e) {
                break;
            }
            const $ = parseHTML(html);
            let added = 0;
            for (const li of toArray($(".chapter-list li"))) {
                const a = sub(li, "a");
                const href = a && a.attr("href");
                if (!href) continue;
                const m = /chapter-(\d+(?:\.\d+)?)/.exec(href);
                if (!m || seen.has(m[1])) continue;
                seen.add(m[1]);
                out.push({ title: decodeEntities(a.attr("title") || a.text() || `Chapter ${m[1]}`).trim(), num: Number(m[1]) });
                added++;
            }
            if (!added) break;
        }
        return out;
    }

    // ── Chapter text ──────────────────────────────────────────────────────────────

    async findChapterPages(chapterId) {
        let html = await fetchHtml(chapterId, BROWSER_HEADERS);
        let $ = parseHTML(html);

        // Chapters may redirect to a mirror that serves a "Loading..." page and forwards via JS.
        if (!toArray($("#content")).length) {
            const redirect = /window\.location\.href\s*=\s*["']([^"']+)["']/.exec(html);
            if (redirect) {
                const target = redirect[1].replace(/\\\//g, "/");
                html = await fetchHtml(absUrl(target), BROWSER_HEADERS);
                $ = parseHTML(html);
            }
        }

        let content = $("#content").html() ?? "";
        if (!content.trim()) {
            throw new Error(`Chapter content (#content) not found for ${chapterId}, possibly a transient fetch issue. Retry.`);
        }

        content = content
            .replace(/<script\b[\s\S]*?<\/script>/gi, "")
            .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, "")
            .replace(/<ins\b[\s\S]*?<\/ins>/gi, "")
            // the site's custom ad elements: <nf-something ...>...</nf-something>
            .replace(/<(nf[\w-]{3,})\b[^>]*>[\s\S]*?<\/\1>/gi, "")
            .replace(/<nf[\w-]{3,}\b[^>]*\/?>/gi, "");

        for (let i = 0; i < 3; i++) {
            content = content.replace(/<div[^>]*class="[^"]*nf-ads[^"]*"[^>]*>[\s\S]*?<\/div>/gi, "");
        }

        content = content.replace(/&nbsp;/g, " ").trim();
        if (!content) throw new Error(`Chapter content was empty after cleaning for ${chapterId}.`);
        return content;
    }
}