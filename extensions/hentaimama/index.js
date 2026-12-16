// HentaiMama extension — ported from the Aniyomi/keiyoushi Kotlin source.
// Mirrors are exposed as servers. Quality: an HLS stream is returned as-is (the player's UI
// handles quality); the "quality" setting only picks between direct files (mp4 etc.), which
// is the only case where this extension has to choose.

const BASE = "https://hentaimama.io";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const HEADERS = { "User-Agent": UA, Referer: `${BASE}/` };
const MIRRORS = ["Mirror 1", "Mirror 2", "Mirror 3"];

const GENRES = ["3D", "Action", "Adventure", "Ahegao", "Anal", "Animal Ears", "Beastiality", "Blackmail", "Blowjob", "Bondage", "Brainwashed", "Bukakke", "Cat Girl", "Comedy", "Cosplay", "Creampie", "Cross-dressing", "Dark Skin", "DeepThroat", "Demons", "Doctor", "Double Penatration", "Drama", "Dubbed", "Ecchi", "Elf", "Eroge", "Facesitting", "Facial", "Fantasy", "Female Doctor", "Female Teacher", "Femdom", "Footjob", "Futanari", "Gangbang", "Gore", "Gyaru", "Harem", "Historical", "Horny Slut", "Housewife", "Humiliation", "Incest", "Inflation", "Internal Cumshot", "Lactation", "Large Breasts", "Lolicon", "Magical Girls", "Maid", "Martial Arts", "Megane", "MILF", "Mind Break", "Molestation", "Non-Japanese", "NTR", "Nuns", "Nurses", "Office Ladies", "Police", "POV", "Pregnant", "Princess", "Public Sex", "Rape", "Rim job", "Romance", "Scat", "School Girls", "Sci-Fi", "Shimapan", "Short", "Shoutacon", "Slaves", "Sports", "Squirting", "Stocking", "Strap-on", "Strapped On", "Succubus", "Super Power", "Supernatural", "Swimsuit", "Tentacles", "Three some", "Tits Fuck", "Torture", "Toys", "Train Molestation", "Tsundere", "Uncensored", "Urination", "Vampire", "Vanilla", "Virgins", "Widow", "X-Ray", "Yuri"];
const PRODUCERS = ["8bit", "Actas", "Active", "AIC", "AIC A.S.T.A.", "Alice Soft", "An DerCen", "Angelfish", "Animac", "AniMan", "Animax", "Antechinus", "APPP", "Armor", "Arms", "Asahi Production", "AT-2", "Blue Eyes", "BOMB! CUTE! BOMB!", "BOOTLEG", "Bunnywalker", "Central Park Media", "CherryLips", "ChiChinoya", "Chippai", "ChuChu", "Circle Tribute", "CLOCKUP", "Collaboration Works", "Comic Media", "Cosmic Ray", "Cosmo", "Cotton Doll", "Cranberry", "D3", "Daiei", "Digital Works", "Discovery", "Dream Force", "Dubbed", "Easy Film", "Echo", "EDGE", "Filmlink International", "Five Ways", "Front Line", "Frontier Works", "Godoy", "Gold Bear", "Green Bunny", "Himajin Planning", "Hokiboshi", "Hoods Entertainment", "Horipro", "Hot Bear", "HydraFXX", "Innocent Grey", "Jam", "JapanAnime", "King Bee", "Kitty Films", "Kitty Media", "Knack Productions", "KSS", "Lemon Heart", "Lune Pictures", "Majin", "Marvelous Entertainment", "Mary Jane", "Media", "Media Blasters", "Milkshake", "Mitsu", "Moonstone Cherry", "Mousou Senka", "MS Pictures", "Nihikime no Dozeu", "Nur", "NuTech Digital", "Obtain Future", "Office Take Off", "OLE-M", "Oriental Light and Magic", "Oz", "Pashmina", "Pink Pineapple", "Pixy", "PoRO", "Production I.G", "Queen Bee", "Sakura Purin Animation", "Schoolzone", "Selfish", "Seven", "Shelf", "Shinkuukan", "Shinyusha", "Shouten", "Silky’s", "Soft Garage", "SoftCel Pictures", "SPEED", "Studio 9 Maiami", "Studio Eromatick", "Studio Fantasia", "Studio Jack", "Studio Kyuuma", "Studio Matrix", "Studio Sign", "Studio Tulip", "Studio Unicorn", "Suzuki Mirano", "T-Rex", "The Right Stuf International", "Toho Company", "Top-Marschal", "Toranoana", "Toshiba Entertainment", "Triangle Bitter", "Triple X", "Union Cho", "Valkyria", "White Bear", "Y.O.U.C", "ZIZ Entertainment", "Zyc"];
const ORDERS = [
    { label: "Weekly Views", value: "weekly" },
    { label: "Monthly Views", value: "monthly" },
    { label: "Alltime Views", value: "alltime" },
    { label: "A-Z", value: "alphabet" },
    { label: "Rating", value: "rating" },
];

function setting(key, dflt) {
    try {
        const v = typeof __settings !== "undefined" ? __settings[key] : undefined;
        return v === undefined || v === null || v === "" ? dflt : v;
    } catch (e) {
        return dflt;
    }
}

// ------------------------------- utilities --------------------------------

function toArray(list) {
    if (!list) return [];
    if (Array.isArray(list)) return list;
    try { const a = Array.from(list); if (a.length || list.length === 0) return a; } catch (e) {}
    if (typeof list.length === "number") { const o = []; for (let i = 0; i < list.length; i++) o.push(list[i]); return o; }
    return [list];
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

function absUrl(u, base = BASE) {
    if (!u) return "";
    try { return new URL(u, base).toString(); } catch (e) { return ""; }
}

// Series ids are site-relative paths without the leading slash ("tvshows/some-title/").
function idFromHref(href) {
    const abs = absUrl(href);
    if (!abs) return "";
    return new URL(abs).pathname.replace(/^\/+/, "");
}

async function bodyOf(r) {
    if (typeof r === "string") return r;
    if (!r) return "";
    for (const k of ["body", "html", "content", "text"]) if (typeof r[k] === "string" && r[k]) return r[k];
    if (typeof r.text === "function") { try { return await r.text(); } catch (e) {} }
    console.log("[hentaimama] headless result had no body field; keys:", Object.keys(r));
    return "";
}

// Plain fetch first; only when the site blocks us (403/503/network error) fall back to the
// headless browser, which is much slower.
async function request(url, opts = {}) {
    const init = { method: opts.method || "GET", headers: { ...HEADERS, ...(opts.headers || {}) } };
    if (opts.body !== undefined) init.body = opts.body;
    let status = -1;
    try {
        const res = await fetch(url, init);
        if (res.ok) return res.text();
        status = res.status;
    } catch (e) { /* fall through */ }
    if ((status === 403 || status === 503 || status === -1) && typeof headless !== "undefined" && headless.available) {
        console.log(`[hentaimama] fetch blocked (${status}) for ${url}, using headless`);
        const h = { waitFor: "dom_ready", timeoutMs: 20000 };
        if (opts.method) h.method = opts.method;
        if (init.headers) h.headers = init.headers;
        if (opts.body !== undefined) h.body = opts.body;
        const body = await bodyOf(await headless.fetch(url, h));
        if (body) return body;
    }
    throw new Error(`HTTP ${status} for ${url}`);
}

// ------------------------------- parsing ------------------------------------

// `el.find(sel)` returns a list of elements here, not a jQuery-style object, so take the
// first element before calling .attr()/.text() on it.
function sub(el, sel) { return Array.from(el.find(sel) || [])[0] || null; }
function subText(el, sel) { const n = sub(el, sel); return n ? n.text() : ""; }
function subAttr(el, sel, name) { const n = sub(el, sel); return n ? n.attr(name) : undefined; }

function parseAnimeList($) {
    const seen = new Set();
    const out = [];
    for (const el of toArray($("article.series-card"))) {
        const href = subAttr(el, "a.sc-poster", "href");
        const id = idFromHref(href);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const title = decodeEntities(subText(el, "h3.sc-title a")).trim();
        if (!title) continue;
        out.push({
            id,
            title,
            url: absUrl(href),
            image: absUrl(subAttr(el, "a.sc-poster img", "src")) || null,
            nsfw: true,
        });
    }
    return out;
}

const EPISODE_NUMBER_RE = /Episode (\d+\.?\d*)/;

function searchParams(filters) {
    const parts = [];
    const multi = (key, v) => (Array.isArray(v) ? v : []).forEach((x) => parts.push(`${key}%5B%5D=${encodeURIComponent(x)}`));
    multi("genres_filter", filters?.genres);
    multi("years_filter", filters?.years);
    multi("studios_filter", filters?.producers);
    const order = filters?.order || ORDERS[0].value;
    return `${parts.length ? parts.join("&") + "&" : ""}submit=Submit&filter=${encodeURIComponent(order)}`;
}

// The player page embeds `sources: [{file, label, type}, ...]`.
function parseSources(playerHtml) {
    const m = /sources:\s*(\[[\s\S]+?\])/.exec(playerHtml);
    if (!m) return [];
    try {
        const arr = JSON.parse(m[1]);
        return arr
            .filter((s) => s && s.file)
            .map((s) => ({ url: s.file.replace(/\\\//g, "/"), label: s.label || "", type: s.type || "" }));
    } catch (e) {
        console.log("[hentaimama] sources parse failed:", e?.message);
        return [];
    }
}

// HLS wins and ignores the quality setting. Direct files: the preferred quality if present,
// else the best one below it, else the lowest above it.
function pickSource(sources) {
    const hls = sources.find((s) => s.type === "hls" || s.url.includes(".m3u8"));
    if (hls) return hls;
    if (!sources.length) return null;

    const res = (s) => parseInt((s.label || "").replace(/\D/g, ""), 10) || 0;
    const want = parseInt(String(setting("quality", "1080p")).replace(/\D/g, ""), 10) || 1080;
    const sorted = [...sources].sort((x, y) => res(y) - res(x)); // best first
    return sorted.find((s) => res(s) === want)
        || sorted.find((s) => res(s) > 0 && res(s) < want)
        || sorted[sorted.length - 1];
}

// --------------------------------- extension --------------------------------

class HentaiMama extends Anime {
    api = BASE;

    async getFilters() {
        const opts = (list) => list.map((x) => ({ label: x, value: x }));
        const year = new Date().getFullYear();
        const years = [];
        for (let y = year; y >= 1987; y--) years.push({ label: String(y), value: String(y) });
        return {
            order: { label: "Order (ignored with text search)", type: "select", options: ORDERS },
            genres: { label: "Genre", type: "multiselect", options: opts(GENRES) },
            years: { label: "Year", type: "multiselect", options: years },
            producers: { label: "Producer", type: "multiselect", options: opts(PRODUCERS) },
        };
    }

    getStreamingSettings() {
        return { episodeServers: MIRRORS, supportsDub: false };
    }

    async search(query, filters, page) {
        try {
            const n = Math.max(1, page | 0); // Hoshi's pages start at 1, like the site's
            let url;
            if (query && query.trim()) {
                url = `${BASE}/page/${n}/?s=${encodeURIComponent(query.replace(/\W/g, " ").trim())}`;
            } else {
                const params = searchParams(filters);
                url = n === 1 ? `${BASE}/advance-search/?${params}` : `${BASE}/advance-search/page/${n}/?${params}`;
            }
            return parseAnimeList(parseHTML(await request(url)));
        } catch (e) {
            console.log("[hentaimama] search failed:", e?.message);
            return [];
        }
    }

    async getMetadata(id) {
        const $ = parseHTML(await request(`${BASE}/${id}`));
        const title = decodeEntities($("h1.dsc-title").text()).trim() || id;
        const image = $("div.dsc-poster img").attr("src");
        const genres = toArray($("div.dsc-genres a")).map((a) => a.text().trim()).filter(Boolean);
        const description = toArray($("div.dsc-desc p")).map((p) => p.text().trim()).filter(Boolean).join("\n\n");
        return {
            title,
            synopsis: description || null,
            image: image ? absUrl(image) : null,
            eps_or_chapters: null,
            rating: null,
            year: null,
            genres,
            nsfw: true,
            anilist_id: null,
            mal_id: null,
            external_ids: {},
        };
    }

    async findEpisodes(contentId) {
        const $ = parseHTML(await request(`${BASE}/${contentId}`));
        const episodes = [];
        const seen = new Set();
        for (const el of toArray($("div.dt-se-list a.dt-se-item"))) {
            const href = absUrl(el.attr("href"));
            if (!href || seen.has(href)) continue;
            seen.add(href);
            const name = decodeEntities(subText(el, ".dt-se-title")).trim();
            const m = EPISODE_NUMBER_RE.exec(name);
            episodes.push({
                id: href,
                number: m ? parseFloat(m[1]) : -1,
                title: name || "Episode",
                url: href,
                image: null,
            });
        }
        return episodes.reverse(); // the site lists newest first
    }

    async findEpisodeServer(episodeId, server, category = "sub") {
        const episodeUrl = absUrl(episodeId);
        const $ = parseHTML(await request(episodeUrl));
        const postId = $("#post_report input[name=idpost]").attr("value");
        if (!postId) throw new Error("Could not find the post id on this episode page");

        const option = parseInt(String(server || "").replace(/\D/g, ""), 10) || 1;

        const ajax = await request(`${BASE}/wp-admin/admin-ajax.php`, {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                "X-Requested-With": "XMLHttpRequest",
                Referer: `${BASE}/`,
            },
            body: `action=get_player_contents&a=${encodeURIComponent(postId)}&i=${option}`,
        });

        // JSON array of HTML fragments; this mirror's fragment sits at index (option - 1).
        let fragments;
        try {
            fragments = JSON.parse(ajax);
        } catch (e) {
            const a = ajax.indexOf("["), b = ajax.lastIndexOf("]");
            fragments = JSON.parse(ajax.slice(a, b + 1));
        }
        const fragment = fragments[option - 1];
        if (!fragment || !String(fragment).trim()) throw new Error(`Mirror ${option} has no player`);

        const iframeSrc = /<iframe[^>]+src=["']([^"']+)["']/i.exec(String(fragment))?.[1];
        if (!iframeSrc) throw new Error(`Mirror ${option} has no iframe`);
        const iframeUrl = absUrl(decodeEntities(iframeSrc));

        const playerHtml = await request(iframeUrl, { headers: { Referer: `${BASE}/` } });
        const chosen = pickSource(parseSources(playerHtml));
        if (!chosen) throw new Error("No playable source found in the player");

        return {
            headers: { Referer: `${BASE}/`, "User-Agent": UA },
            source: { url: chosen.url, subtitles: [], chapters: [] },
        };
    }
}