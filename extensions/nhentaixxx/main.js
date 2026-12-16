// NHentai.xxx for Hoshi
// Port of keiyoushi GalleryAdults + NHentaiXXX (Mihon). Language is a user setting.

const BASE = "https://nhentai.xxx";
const HOST = "nhentai.xxx";

// setting value -> [site language slug, data-languages code]
const LANGS = {
    en: ["english", "1"],
    ja: ["japanese", "2"],
    zh: ["chinese", "3"],
    all: ["", null],
};

const NEXT_SEL = ".pagination li.active + li:not(.disabled), a[rel='next']";
const ITEM_SEL = ".galleries_box .gallery_item, .fav_item";

/* ---------- settings ---------- */

function langKey() {
    const k = __settings.language ?? "en";
    return LANGS[k] ? k : "en";
}
function langSlug() { return LANGS[langKey()][0]; }
function langCode() { return LANGS[langKey()][1]; }
function shortTitleOn() {
    const v = __settings.shortTitle;
    return v === true || v === "true";
}

/* ---------- small helpers ---------- */

function absUrl(u) {
    if (!u) return "";
    try { return new URL(u, BASE).href; } catch (e) { return u; }
}

// $ (parseHTML result) is a function, an element has .find
function all(ctx, sel) {
    const r = typeof ctx === "function" ? ctx(sel) : ctx.find(sel);
    return Array.from(r || []);
}
function first(ctx, sel) { return all(ctx, sel)[0] || null; }

function decode(s) {
    return s.replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

// jsoup's Element.ownText(): text of direct text nodes only
function ownText(el) {
    if (!el) return "";
    const h = el.html() || "";
    return decode(
        h.replace(/<([a-z0-9]+)\b[^>]*>[\s\S]*?<\/\1>/gi, "").replace(/<[^>]+>/g, "")
    ).trim();
}

function imgAttr(el) {
    if (!el) return null;
    for (const a of ["data-cfsrc", "data-src", "data-lazy-src"]) {
        const v = el.attr(a);
        if (v) return absUrl(v);
    }
    const ss = el.attr("srcset");
    if (ss) return absUrl(ss.trim().split(/\s+/)[0]);
    const s = el.attr("src");
    return s ? absUrl(s) : null;
}

function thumbnailToFull(url) {
    return url.replace(/t\.(\w+)$/, ".$1");
}

function addPage(url, page) {
    const u = url.replace(/\/+$/, "");
    return `${u}${u.includes("?") ? "&" : "/?"}page=${page}`;
}

function shorten(t) {
    return t.replace(/(\[[^\]]*\]|[({][^)}]*[)}])/g, "").trim();
}

function galleryIdFromHref(href) {
    const parts = (href || "").split("?")[0].replace(/\/+$/, "").split("/");
    return parts[parts.length - 1];
}

function buildQuery(tags, query) {
    return tags.concat([query])
        .filter(s => s && s.trim())
        .map(s => {
            const t = s.trim().replace(/(^|[^,])\s+/g, "$1+").replace(/ /g, "");
            return encodeURIComponent(t).replace(/%2B/g, "+").replace(/%2C/g, ",");
        })
        .join(",");
}

function inputValue($, id) {
    const el = first($, `input#${id}`);
    return el ? (el.attr("value") || "") : "";
}

/* ---------- listing ---------- */

function popularUrl() {
    const slug = langSlug();
    if (!slug) return `${BASE}/search/?key=&sort=popular`;
    return `${BASE}/language/${slug}/popular`;
}

function latestUrl() {
    const slug = langSlug();
    return slug ? `${BASE}/language/${slug}` : `${BASE}/`;
}

function parseListing(html) {
    const $ = parseHTML(html);
    const hasNext = all($, NEXT_SEL).length > 0;
    const slug = langSlug();
    const code = langCode();

    const items = [];
    for (const el of all($, ITEM_SEL)) {
        const a = first(el, "a");
        const href = a ? a.attr("href") : null;
        const titleEl = first(el, ".caption");
        if (!href || !titleEl) continue;
        let title = titleEl.text().trim();
        if (shortTitleOn()) title = shorten(title);
        const dl = el.attr("data-languages") || "";
        items.push({
            id: galleryIdFromHref(href),
            title,
            url: absUrl(href),
            image: imgAttr(first(el, "img")),
            nsfw: true,
            _lang: code && dl === code ? slug : "other",
        });
    }

    // language filter (speechless always passes, nothing is filtered on "all")
    let results = items.filter(i => !slug || i._lang === slug);
    if (results.length === 0 && hasNext && items.length > 0) results = [items[0]];

    return results.map(({ _lang, ...rest }) => rest);
}

/* ---------- tags (filter data) ---------- */

async function loadTags() {
    const cached = state.get("tags");
    if (cached && cached.length) return cached;

    const pages = await Promise.all([1, 2, 3, 4, 5].map(async p => {
        try {
            const res = await fetch(addPage(`${BASE}/tags/popular`, p));
            if (!res.ok) return [];
            const $ = parseHTML(await res.text());
            return all($, "a.tag_btn").map(el => {
                const nameEl = first(el, ".list_tag, .tag_name");
                const name = nameEl ? nameEl.text().trim() : "";
                const uri = galleryIdFromHref(el.attr("href"));
                return { name, uri };
            }).filter(t => t.name && t.uri);
        } catch (e) {
            return [];
        }
    }));

    const seen = {};
    const tags = [];
    for (const t of pages.flat()) {
        if (seen[t.uri]) continue;
        seen[t.uri] = true;
        tags.push(t);
    }
    tags.sort((a, b) => a.name.localeCompare(b.name));
    if (tags.length) state.set("tags", tags);
    return tags;
}

/* ---------- details ---------- */

function getInfo($, tag) {
    const out = [];
    for (const block of all($, ".gallery_top .tags")) {
        if (!block.text().includes(tag)) continue;
        for (const a of all(block, "a.tag_btn")) {
            out.push(ownText(first(a, ".tag_name")));
            const sp = first(a, ".split_tag");
            if (sp) out.push(sp.text().replace(/^\|\s*/, "").trim());
        }
    }
    return out.map(s => s.trim()).filter(Boolean).sort().join(", ");
}

function parseDetails($) {
    const h1 = first($, ".gallery_top h1") || first($, "h1");
    const fullTitle = h1 ? h1.text().trim() : "";
    const title = shortTitleOn() ? shorten(fullTitle) : fullTitle;

    const artists = getInfo($, "Artists") || getInfo($, "Groups");
    const parts = [];
    if (artists) parts.push(`**Artists**: ${artists}`);
    for (const tag of ["Parodies", "Characters", "Groups", "Languages", "Categories", "Category"]) {
        const v = getInfo($, tag);
        if (v) parts.push(`**${tag}**: ${v}`);
    }
    const pages = inputValue($, "load_pages");
    if (pages) parts.push(`**Pages**: ${pages}`);
    const alt = first($, "h1 + h2") || first($, ".subtitle");
    const altText = alt ? ownText(alt) : "";
    if (altText) parts.push(`**Alternative title**: ${altText}`);
    if (shortTitleOn() && fullTitle) parts.push(`**Full title**: ${fullTitle}`);

    const genres = getInfo($, "Tags");
    return {
        title,
        synopsis: parts.join("\n\n") || null,
        image: imgAttr(first($, ".cover img")),
        eps_or_chapters: 1,
        rating: null,
        year: null,
        genres: genres ? genres.split(", ") : [],
        nsfw: true,
        anilist_id: null,
        mal_id: null,
        external_ids: {},
    };
}

async function loadGallery(id) {
    const res = await fetch(`${BASE}/g/${id}/`);
    if (!res.ok) throw new Error(`Failed to fetch gallery ${id} (${res.status})`);
    return parseHTML(await res.text());
}

/* ---------- pages ---------- */

const EXT = { p: "png", b: "bmp", g: "gif", w: "webp" };

// Mihon's client sent this implicitly; image CDNs often reject requests without it.
// NOTE: unverified that Hoshi honours a per-page `headers` field.
const IMG_HEADERS = {
    Referer: `${BASE}/`,
    Origin: BASE,
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

function parseJsonBlock($) {
    for (const s of all($, "script")) {
        const code = s.html() || s.text() || "";
        if (!code.includes("parseJSON")) continue;
        const marker = '$.parseJSON(\'{"fl":';
        const i = code.indexOf(marker);
        if (i < 0) continue;
        const rest = code.slice(i + marker.length);
        const j = rest.indexOf(',"th":');
        if (j < 0) continue;
        return rest.slice(0, j).trim();
    }
    return null;
}

function imagesBase($) {
    const loadDir = inputValue($, "load_dir");
    const loadId = inputValue($, "load_id");
    const n = inputValue($, "load_server");
    let server;
    if (n) {
        server = `i${n}.${HOST}`;
    } else {
        const cover = imgAttr(first($, ".cover img"));
        server = cover ? new URL(cover).host : HOST;
    }
    return `https://${server}/${loadDir}/${loadId}`;
}

async function pagesFromThumbs($) {
    const total = parseInt(inputValue($, "load_pages"), 10) || 0;
    const imgs = all($, ".gallery_thumb a")
        .map(a => imgAttr(first(a, "img")))
        .filter(Boolean);

    if (total > imgs.length) {
        const token = (first($, "meta[name=csrf-token]") || { attr: () => "" }).attr("content") || "";
        const server = inputValue($, "load_server");
        const form = {
            u_id: inputValue($, "gallery_id"),
            g_id: inputValue($, "load_id"),
            img_dir: inputValue($, "load_dir"),
            visible_pages: String(imgs.length),
            total_pages: String(total),
            type: "2",
        };
        if (token) form._token = token;
        if (server) form.server = server;

        let more = [];
        try {
            const res = await fetch(`${BASE}/inc/thumbs_loader.php`, {
                method: "POST",
                headers: {
                    "X-Requested-With": "XMLHttpRequest",
                    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                },
                body: new URLSearchParams(form).toString(),
            });
            const $m = parseHTML(await res.text());
            more = all($m, "a").map(a => imgAttr(first(a, "img"))).filter(Boolean);
        } catch (e) { /* fall through to dummy */ }

        if (more.length) {
            imgs.push(...more);
        } else if (imgs.length) {
            // sequential guess from the first thumbnail's extension
            const base = imagesBase($);
            const ext = imgs[0].split(".").pop();
            for (let i = imgs.length + 1; i <= total; i++) imgs.push(`${base}/${i}t.${ext}`);
        }
    }
    return imgs.map(u => ({ url: thumbnailToFull(u), headers: IMG_HEADERS }));
}

/* ---------- extension ---------- */

class NHentaiXXX extends Manga {
    async getFilters() {
        const tags = await loadTags();
        const filters = {
            sort: {
                label: "Sort By",
                type: "select",
                options: [
                    { label: "Popular", value: "popular" },
                    { label: "Latest", value: "latest" },
                ],
            },
        };
        if (tags.length) {
            filters.tags = {
                label: "Tags",
                type: "multiselect",
                // value = "<uri>|<name>": uri for single-tag browsing, name for search
                options: tags.map(t => ({ label: t.name, value: `${t.uri}|${t.name}` })),
            };
        }
        if (langKey() === "en") {
            // this site treats all speechless as English
            filters.speechless = { label: "Show speechless items only", type: "boolean" };
        }
        filters.random = { label: "Random manga", type: "boolean" };
        return filters;
    }

    async search(query, filters, page) {
        page = Math.max(1, page | 0); // Hoshi's search pages start at 1, like the site's
        filters = filters || {};
        query = (query || "").trim();

        // numeric query = open gallery by id
        if (/^\d+$/.test(query)) {
            try {
                const $ = await loadGallery(query);
                const d = parseDetails($);
                return [{
                    id: query,
                    title: d.title,
                    url: `${BASE}/g/${query}/`,
                    image: d.image,
                    nsfw: true,
                }];
            } catch (e) {
                return [];
            }
        }

        if (filters.random === true) {
            const res = await fetch(`${BASE}/random/`);
            if (!res.ok) return [];
            const id = galleryIdFromHref(res.url);
            const $ = parseHTML(await res.text());
            const d = parseDetails($);
            return [{ id, title: d.title, url: `${BASE}/g/${id}/`, image: d.image, nsfw: true }];
        }

        const popular = (filters.sort ?? "popular") === "popular";
        const selected = (filters.tags || []).map(v => {
            const i = v.indexOf("|");
            return { uri: v.slice(0, i), name: v.slice(i + 1) };
        });

        let url;
        if (langKey() === "en" && filters.speechless === true) {
            url = `${BASE}/language/speechless${popular ? "/popular" : ""}`;
        } else if (selected.length === 1 && !query) {
            url = `${BASE}/tag/${selected[0].uri}${popular ? "/popular" : ""}`;
        } else if (selected.length > 1 || query) {
            url = `${BASE}/search/?key=${buildQuery(selected.map(t => t.name), query)}${popular ? "&sort=popular" : ""}`;
        } else {
            url = popular ? popularUrl() : latestUrl();
        }

        const res = await fetch(addPage(url, page));
        if (!res.ok) return [];
        return parseListing(await res.text());
    }

    async getMetadata(id) {
        const $ = await loadGallery(id);
        return parseDetails($);
    }

    async findChapters(contentId) {
        // galleries are single-chapter
        return [{ id: String(contentId), title: "Chapter", number: 1, index: 0 }];
    }

    async findChapterPages(chapterId) {
        const $ = await loadGallery(chapterId);

        const json = parseJsonBlock($);
        if (json) {
            try {
                const files = JSON.parse(json);
                const base = imagesBase($);
                const pages = Object.keys(files).map(k => {
                    const ext = EXT[String(files[k]).split(",")[0]] || "jpg";
                    return { url: `${base}/${k}.${ext}`, headers: IMG_HEADERS };
                });
                if (pages.length) return pages;
            } catch (e) {
                console.log("NHentaiXXX: failed to decode page JSON, using thumbnails");
            }
        }
        return pagesFromThumbs($);
    }
}