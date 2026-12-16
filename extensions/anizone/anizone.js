// AniZone extension — ported from the Aniyomi/Tachiyomi Kotlin source.

const BASE = "https://anizone.to";

// The site answers bursts with 429 + Retry-After; wait it out instead of failing.
async function fetchRetry(url, options) {
    for (let attempt = 0; ; attempt++) {
        const res = await fetch(url, options);
        if (res.status !== 429 || attempt >= 3) return res;
        const wait = Math.min(Number(res.headers.get("retry-after")) || 5, 15) * 1000;
        console.log(`[anizone] 429 on ${url}, retrying in ${wait} ms`);
        await new Promise((r) => setTimeout(r, wait));
    }
}
const MAX_SERVER_SLOTS = 3;
const MAX_PAGINATION_ITERATIONS = 50;
// Title language comes from the "titleLang" setting: "1" English (default) or "5" Romaji.

// ------------------------------- utilities --------------------------------

function toArray(list) {
    if (!list) return [];
    if (Array.isArray(list)) return list;
    try {
        const arr = Array.from(list);
        if (arr.length || list.length === 0) return arr;
    } catch (e) {
        console.log("[anizone] toArray: Array.from failed:", e?.message);
    }
    if (typeof list.length === "number") {
        const out = [];
        for (let i = 0; i < list.length; i++) out.push(list[i]);
        return out;
    }
    return [list];
}

const ENTITY_MAP = {
    amp: "&", lt: "<", gt: ">", quot: '"', "#039": "'", apos: "'", nbsp: " ",
};

function decodeEntities(str) {
    return str.replace(/&(#\d+|#x[0-9a-f]+|[a-z0-9]+);/gi, (m, code) => {
        if (code[0] === "#") {
            const cp = code[1].toLowerCase() === "x"
                ? parseInt(code.slice(2), 16)
                : parseInt(code.slice(1), 10);
            return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
        }
        return ENTITY_MAP[code] ?? m;
    });
}

function cleanText(s) {
    if (!s) return s;
    return decodeEntities(s).replace(/\\\//g, "/").replace(/`/g, "'").trim();
}

function unescapeXData(s) {
    return s
        .replace(/\\u0022/g, '"')
        .replace(/\\u0026/g, "&")
        .replace(/\\'/g, "'")
        .replace(/\\\//g, "/")
        .replace(/\\\\/g, "\\");
}

function extractJsonParseArg(xData, key) {
    const re = new RegExp(key + ":\\s*JSON\\.parse\\('((?:[^'\\\\]|\\\\.)*)'\\)");
    const m = re.exec(xData);
    return m ? m[1] : null;
}

function extractJsonFromXData(xData, key) {
    const raw = extractJsonParseArg(xData, key);
    if (!raw) return null;
    try {
        return JSON.parse(unescapeXData(raw));
    } catch (e) {
        console.log(`[anizone] extractJsonFromXData(${key}) parse failed:`, e?.message);
        return null;
    }
}

// ------------------------------- settings ----------------------------------
// Only the title language is configurable. Subtitle tracks are always returned in full, and
// quality/audio are left to the player (it receives the HLS master playlist).

function setting(key, dflt) {
    try {
        const v = typeof __settings !== "undefined" ? __settings[key] : undefined;
        return v === undefined || v === null || v === "" ? dflt : v;
    } catch (e) {
        return dflt;
    }
}

function titleLang() {
    const v = String(setting("titleLang", "1"));
    return v === "5" ? "5" : "1";
}

// --------------------- tolerant x-data list parsing -------------------------
// AniZone hex-escapes every quote in x-data uniformly (\u0022), so a quote inside text
// (an episode summary, say) breaks JSON.parse for the WHOLE array. Parse object by object,
// strip long text fields we never read first, and drop only the elements that still fail.

function findRawJsonParseArg(xData, key) {
    const re = /([a-zA-Z0-9_]+):\s*JSON\.parse\('((?:[^'\\]|\\.)*)'\)/g;
    let m;
    while ((m = re.exec(xData))) if (m[1] === key) return m[2];
    return null;
}

function stripXDataTextField(raw, key) {
    const re = new RegExp(String.raw`(\\u0022${key}\\u0022:\\u0022).*?(\\u0022,\\u0022|\\u0022\})`, "gs");
    return raw.replace(re, "$1$2");
}

function sanitizeInvalidEscapes(s) {
    return s
        .replace(/\\&/g, "&")
        .replace(/\\'/g, "'")
        .replace(/\\0/g, "\\u0000")
        .replace(/\\x([0-9a-fA-F]{2})/g, (m, h) => "\\u00" + h.toLowerCase())
        .replace(/\\(?!["\\/bfnrt]|u[0-9a-fA-F]{4})/g, "");
}

function splitTopLevelJsonObjects(rawArray) {
    const body = rawArray.trim().replace(/^\[/, "").replace(/\]$/, "");
    const chunks = [];
    let depth = 0, start = -1;
    for (let i = 0; i < body.length; i++) {
        const c = body[i];
        if (c === "{") { if (depth === 0) start = i; depth++; }
        else if (c === "}") {
            depth--;
            if (depth === 0 && start !== -1) { chunks.push(body.slice(start, i + 1)); start = -1; }
        }
    }
    return chunks;
}

function extractJsonListFromXData(xData, key, stripFields = []) {
    const rawArray = findRawJsonParseArg(xData, key);
    if (rawArray == null) return null;
    const out = [];
    for (const rawEl of splitTopLevelJsonObjects(rawArray)) {
        try {
            const stripped = stripFields.reduce((acc, f) => stripXDataTextField(acc, f), rawEl);
            out.push(JSON.parse(sanitizeInvalidEscapes(unescapeXData(stripped))));
        } catch (e) { /* drop this element only */ }
    }
    return out;
}

// title_list is a lang-code -> title map; AniZone always has "1" (English)
// and "5" (Romaji). A JSON array instead of object means "no titles" (mirrors
// TitleListSerializer's array -> emptyMap() behavior).
function normalizeTitleList(x) {
    if (!x || Array.isArray(x)) return {};
    return x;
}

function preferredTitleFromMap(titles, lang) {
    if (!titles) return null;
    return titles[lang] ?? titles["1"] ?? titles["5"] ?? null;
}

const DOMAIN_RE = /^https?:\/\/[^/]+/;
function toRelativeUrl(u) {
    if (!u) return "";
    return u.replace(/\\\//g, "/").replace(DOMAIN_RE, "").replace(/^\/+/, "");
}

function parseDate(dateStr) {
    if (!dateStr) return 0;
    const t = Date.parse(`${dateStr}T00:00:00Z`);
    return Number.isNaN(t) ? 0 : t;
}

// Release year, used by core to tell seasons apart ("Jujutsu Kaisen" vs
// "Jujutsu Kaisen (2023)"). Sources, most reliable first:
//  1. a trailing "(YYYY)" in the title or in <title> ("Jujutsu Kaisen (2023) — AniZone"),
//     which AniZone adds exactly where it has to disambiguate;
//  2. the info line under the "Start Watching" button: "TV Series Completed 23 Episodes 2023"
//     (present on every series, including the ones without a suffix);
//  3. an air_date field in the page's JSON, if one ever shows up.
function extractYear(title, pageTitle, html) {
    const valid = (y) => (y >= 1900 && y <= 2100 ? y : null);

    for (const t of [title, pageTitle]) {
        const m = /\((\d{4})\)\s*(?:[—–-].*)?$/.exec(t || "");
        if (m && valid(+m[1])) return +m[1];
    }

    const text = (html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    let m = /\bEpisodes?\s+((?:19|20)\d{2})\b/.exec(text);
    if (m) return +m[1];

    // tolerate quoting/escaping inside x-data ("air_date":"2018-.., &quot;air_date&quot;:&quot;2018-..)
    m = /air_date(?:&quot;|&#0?34;|\\u0022|["'\s:\\])+((?:19|20)\d{2})-/.exec(html || "");
    return m ? +m[1] : null;
}

// ------------------------------ Livewire -----------------------------------

function getCsrf($) {
    const token = $('script[data-csrf]').attr("data-csrf") || "";
    console.log("[anizone] getCsrf ->", token ? `${token.slice(0, 8)}...` : "(empty)");
    return token;
}

function getSnapshot($) {
    // The page's own component (Kotlin: main > div/ul[wire:snapshot]). The first
    // [wire:snapshot] on the page is layout.navbar, which 500s on loadPage/setVideo.
    const raw = $('main > div[wire\\:snapshot], main > ul[wire\\:snapshot]').attr("wire:snapshot");
    console.log("[anizone] getSnapshot -> found:", !!raw, "len:", raw?.length ?? 0);
    return raw ? raw.replace(/&quot;/g, '"') : "";
}

// Livewire only accepts the CSRF token together with the session cookies of the page load
// (XSRF-TOKEN + anizone_session); without them every POST is a 419.
function cookieHeader(res) {
    return Object.entries(res.cookies || {}).map(([k, v]) => `${k}=${v}`).join("; ");
}

async function loadInitial(slug) {
    const url = `${BASE}${slug}`;
    console.log("[anizone] loadInitial GET", url);
    const res = await fetchRetry(url);
    console.log("[anizone] loadInitial status", res.status, res.ok);
    if (!res.ok) throw new Error(`anizone returned HTTP ${res.status} for ${slug}`);
    const html = await res.text();
    console.log("[anizone] loadInitial html length", html.length);
    const $ = parseHTML(html);
    return { $, html, snapshot: getSnapshot($), token: getCsrf($), cookies: cookieHeader(res), slug };
}

async function livewireCall(listState, calls) {
    console.log("[anizone] livewireCall", JSON.stringify(calls), "slug:", listState.slug);
    const post = () => fetchRetry(`${BASE}/livewire/update`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "*/*",
            "X-Livewire": "",
            Origin: BASE,
            Referer: `${BASE}${listState.slug}`,
            Cookie: listState.cookies || "",
        },
        body: JSON.stringify({
            _token: listState.token,
            components: [
                { snapshot: listState.snapshot, updates: {}, calls },
            ],
        }),
    });
    let res = await post();
    if (res.status === 419) {
        // expired CSRF token / snapshot: reload the page for fresh ones and retry once
        console.log("[anizone] livewireCall got 419, refreshing token+snapshot");
        const fresh = await loadInitial(listState.slug);
        listState.token = fresh.token;
        listState.snapshot = fresh.snapshot;
        listState.cookies = fresh.cookies;
        res = await post();
    }
    console.log("[anizone] livewireCall status", res.status);
    if (!res.ok) throw new Error(`anizone returned HTTP ${res.status} loading more items`);
    const dto = await res.json();
    const component = dto.components?.[0];
    if (!component) {
        console.log("[anizone] livewireCall: no component in response", JSON.stringify(dto).slice(0, 500));
        return { $: parseHTML(""), items: null, nextCursor: "", hasMore: false };
    }
    const html = component.effects.html.replace(/\\"/g, '"').replace(/\\n/g, "");
    listState.snapshot = component.snapshot.replace(/\\"/g, '"');

    const dispatch = component.effects.dispatches?.find((d) => d.name === "items-loaded");
    console.log(
        "[anizone] livewireCall dispatch found:", !!dispatch,
        "items:", dispatch?.params?.items?.length ?? null,
        "nextCursor:", dispatch?.params?.nextCursor,
        "hasMore:", dispatch?.params?.hasMore,
    );

    return {
        $: parseHTML(html),
        // dispatch.params.items comes straight out of res.json(), already a
        // plain JS array/object — no x-data unescaping needed here.
        items: dispatch?.params?.items ?? null,
        nextCursor: dispatch?.params?.nextCursor ?? "",
        hasMore: dispatch?.params?.hasMore ?? false,
    };
}

// --------------------------- items JSON mapping -----------------------------

function isWrappedAnimeItem(item) {
    return item && typeof item === "object" && "anime" in item;
}

function mapAnimeItems(items, lang) {
    const out = [];
    for (const item of items) {
        try {
            let cleanUrl, titleList, mainTitle, image;
            if (isWrappedAnimeItem(item)) {
                cleanUrl = toRelativeUrl(item.anime?.url);
                titleList = normalizeTitleList(item.anime?.title_list);
                mainTitle = item.anime?.main_title;
                image = item.snapshot || item.teaser || null;
            } else {
                cleanUrl = toRelativeUrl(item.url);
                titleList = normalizeTitleList(item.title_list);
                mainTitle = item.main_title;
                image = item.cover || null;
            }
            if (!cleanUrl) {
                console.log("[anizone] mapAnimeItems: skipping item with no url");
                continue;
            }
            const title = preferredTitleFromMap(titleList, lang)
                || (mainTitle && mainTitle.trim() ? mainTitle : null);
            if (!title) {
                console.log("[anizone] mapAnimeItems: skipping item with no title, url=", cleanUrl);
                continue;
            }
            const slug = cleanUrl.replace(/^anime\//, "");
            out.push({
                id: slug,
                title: cleanText(title),
                url: `${BASE}/${cleanUrl}`,
                image,
                nsfw: false,
            });
        } catch (e) {
            console.log("[anizone] mapAnimeItems: skipping bad item:", e?.message);
        }
    }
    return out;
}

function mapEpisodeItems(items, lang) {
    const out = [];
    for (const item of items) {
        try {
            const cleanUrl = toRelativeUrl(item.url);
            if (!cleanUrl) {
                console.log("[anizone] mapEpisodeItems: skipping item with no url");
                continue;
            }
            const baseName = `Episode ${item.slug}`;
            const titleList = normalizeTitleList(item.title_list);
            const episodeTitle = preferredTitleFromMap(titleList, lang);
            const name = episodeTitle && episodeTitle !== "Unknown" ? `${baseName} - ${episodeTitle}` : baseName;
            const number = parseFloat(item.slug);
            out.push({
                id: `${BASE}/${cleanUrl}`,
                number: Number.isFinite(number) ? number : -1,
                title: cleanText(name),
                url: `${BASE}/${cleanUrl}`,
                image: null,
            });
        } catch (e) {
            console.log("[anizone] mapEpisodeItems: skipping bad item:", e?.message);
        }
    }
    return out;
}

// Reads the `items: JSON.parse('...')` array straight out of the SSR'd
// page's Alpine x-data, for the initial (non-Livewire) page load.
function getItemsFromXData($, stripFields = []) {
    const xData = $('[x-data*=items]').attr("x-data") || "";
    if (!xData) {
        console.log("[anizone] getItemsFromXData: no [x-data*=items] container found");
        return null;
    }
    let items = extractJsonListFromXData(xData, "items", stripFields);
    if (!items || !items.length) items = extractJsonFromXData(xData, "items"); // non-array / odd shapes
    console.log("[anizone] getItemsFromXData: parsed", Array.isArray(items) ? items.length : items, "items");
    return Array.isArray(items) ? items : null;
}

// ------------------------- DOM scrape fallback ------------------------------
// Only used if the items-JSON path above doesn't parse (e.g. site markup
// changed). Best-effort, less precise than the JSON path.

function scrapeAnimeListDom($) {
    const candidates = toArray($(".grid > div, .grid > li, li.space-y-3"));
    console.log("[anizone] DOM fallback: candidate elements:", candidates.length);
    const results = [];
    candidates.forEach((el, idx) => {
        const links = toArray(el.find('a[href*="/anime/"]'));
        if (links.length === 0) return;
        let titleLink = null;
        for (const l of links) {
            const path = (l.attr("href") || "").split("/anime/")[1]?.replace(/^\/|\/$/g, "");
            if (path && !path.includes("/")) { titleLink = l; break; }
        }
        if (!titleLink) titleLink = links[0];
        const href = titleLink.attr("href");
        if (!href) return;
        let url;
        try {
            url = new URL(href, BASE).toString();
        } catch {
            return;
        }
        const slug = url.split("/anime/")[1]?.replace(/\/$/, "");
        if (!slug) return;
        const title = titleLink.attr("title") || titleLink.text();
        if (!title) {
            console.log(`[anizone]  DOM[${idx}] skipped: no title`);
            return;
        }
        const image = toArray(el.find("img"))[0]?.attr("src") || null;
        results.push({ id: slug, title: cleanText(title), url, image, nsfw: false });
    });
    return results;
}

function scrapeEpisodeListDom($) {
    const items = toArray($("ul > li"));
    console.log("[anizone] DOM fallback episode <li>:", items.length);
    const episodes = [];
    items.forEach((el) => {
        const link = toArray(el.find('a[href*="/anime/"]'))[0] || toArray(el.find("a[href]"))[0];
        if (!link) return;
        let url;
        try {
            url = new URL(link.attr("href"), BASE).toString();
        } catch {
            return;
        }
        const h3 = toArray(el.find("h3"))[0];
        const baseName = (h3 ? h3.text() : "Episode").split(":")[0].trim() || "Episode";
        const numMatches = baseName.match(/\d+(\.\d+)?/g);
        const number = numMatches ? parseFloat(numMatches[numMatches.length - 1]) : -1;
        episodes.push({ id: url, number, title: baseName, url, image: null });
    });
    return episodes;
}

// ------------------------- combined list resolution --------------------------

function resolveAnimeList($, lang) {
    const items = getItemsFromXData($);
    if (items && items.length) return mapAnimeItems(items, lang);
    console.log("[anizone] resolveAnimeList: falling back to DOM scrape");
    return scrapeAnimeListDom($);
}

function resolveEpisodeList($, lang) {
    const items = getItemsFromXData($, ["summary"]);
    if (items && items.length) return mapEpisodeItems(items, lang);
    console.log("[anizone] resolveEpisodeList: falling back to DOM scrape");
    return scrapeEpisodeListDom($);
}

// --------------------------------- extension --------------------------------

class AniZone extends Anime {
    api = BASE;

    async getFilters() {
        return {
            sort: {
                label: "Sort",
                type: "select",
                options: [
                    { label: "A-Z", value: "title-asc" },
                    { label: "Z-A", value: "title-desc" },
                    { label: "Earliest Release", value: "release-asc" },
                    { label: "Latest Release", value: "release-desc" },
                    { label: "First Added", value: "added-asc" },
                    { label: "Last Added", value: "added-desc" },
                ],
            },
        };
    }

    getStreamingSettings() {
        return {
            episodeServers: Array.from({ length: MAX_SERVER_SLOTS }, (_, i) => String(i + 1)),
            supportsDub: false,
        };
    }

    async search(query, filters, page) {
        console.log(`[anizone] search() query=${JSON.stringify(query)} page=${page} filters=${JSON.stringify(filters)}`);
        try {
            const sort = filters?.sort ?? "title-asc";
            const listKey = `list:${query}:${sort}`;
            const saved = state.get(listKey);

            // Hoshi's pages start at 1; later pages continue from the cursor page 1 saved.
            const isFirstPage = (page | 0) <= 1;
            if (!isFirstPage && !saved) return [];

            if (isFirstPage) {
                const slug = query
                    ? `/anime?search=${encodeURIComponent(query)}&sort=${sort}`
                    : `/anime?sort=${sort}`;
                const st = await loadInitial(slug);
                const items = resolveAnimeList(st.$, titleLang());

                const nextCursor = /nextCursor:\s*'([^']+)'/.exec(st.html)?.[1] ?? "";
                console.log("[anizone] search() first page nextCursor:", nextCursor);
                state.set(listKey, { snapshot: st.snapshot, token: st.token, cookies: st.cookies, slug: st.slug, cursor: nextCursor });

                console.log("[anizone] search() first page returning", items.length, "items");
                return items;
            }

            if (!saved.cursor) {
                console.log("[anizone] search() later page: no cursor left, returning []");
                return [];
            }

            const result = await livewireCall(saved, [
                { method: "loadPage", params: [saved.cursor] },
            ]);
            saved.cursor = result.nextCursor;
            state.set(listKey, saved);

            const items = result.items ? mapAnimeItems(result.items, titleLang()) : resolveAnimeList(result.$, titleLang());
            console.log("[anizone] search() later page returning", items.length, "items");
            return items;
        } catch (e) {
            console.log("[anizone] search() THREW:", e?.message, e?.stack);
            throw e;
        }
    }

    async getMetadata(id) {
        console.log("[anizone] getMetadata()", id);
        const res = await fetchRetry(`${this.api}/anime/${id}`);
        console.log("[anizone] getMetadata status", res.status);
        const html = await res.text();
        const $ = parseHTML(html);

        // Detail page uses the same x-data JSON.parse convention, keyed
        // "anmTitles" here rather than "items" / "title_list".
        const xData = $('[x-data*=anmTitles]').attr("x-data") || "";
        const titleMap = extractJsonFromXData(xData, "anmTitles");
        const fallbackFn = /getTitle\([^,]+,\s*'([^']+)'\)/.exec(xData)?.[1];
        const fallback = (fallbackFn && fallbackFn.trim()) || $("h1").text() || $("title").text().split(" — AniZone")[0];
        const title = preferredTitleFromMap(titleMap, titleLang()) || fallback;

        const image = $("div.flex.items-start img").attr("src") || null;

        const genres = toArray($('a[href*="/tag/"]'))
            .map((el) => el.text().trim())
            .filter(Boolean);

        let synopsis = null;
        try {
            const synEl = toArray($("div:has(> h3:contains(Synopsis)) > div"))[0];
            if (synEl) synopsis = cleanText(synEl.html().replace(/<br\s*\/?>/gi, "\n"));
        } catch (e) {
            console.log("[anizone] getMetadata synopsis selector failed:", e?.message);
        }

        const year = extractYear(title, $("title").text(), html);
        const epsMatch = />\s*(\d+)\s+Episodes?\s*</i.exec(html);

        console.log("[anizone] getMetadata result title:", title, "year:", year, "genres:", genres);

        return {
            title: cleanText(title),
            synopsis,
            image,
            eps_or_chapters: epsMatch ? Number(epsMatch[1]) : null,
            rating: null,
            year,
            genres,
            nsfw: false,
            anilist_id: null,
            mal_id: null,
            external_ids: {},
        };
    }

    async findEpisodes(contentId) {
        console.log("[anizone] findEpisodes()", contentId);
        const slug = `/anime/${contentId}`;
        const st = await loadInitial(slug);

        let episodes = resolveEpisodeList(st.$, titleLang());
        const seen = new Set(episodes.map((e) => e.url));

        let cursor = /nextCursor:\s*'([^']+)'/.exec(st.html)?.[1] ?? "";
        let hasMore = !!cursor;
        let iterations = 0;
        const listState = { snapshot: st.snapshot, token: st.token, cookies: st.cookies, slug: st.slug };

        while (hasMore && cursor && iterations < MAX_PAGINATION_ITERATIONS) {
            iterations++;
            console.log(`[anizone] findEpisodes() pagination iteration ${iterations}, cursor=${cursor}`);
            let result;
            try {
                result = await livewireCall(listState, [
                    { method: "loadPage", params: [cursor] },
                ]);
            } catch (e) {
                if (!episodes.length) throw e;
                console.log(`[anizone] findEpisodes() stopped at ${episodes.length} episodes:`, e?.message);
                break;
            }
            const newEpisodes = result.items ? mapEpisodeItems(result.items, titleLang()) : scrapeEpisodeListDom(result.$);
            for (const ep of newEpisodes) {
                if (!seen.has(ep.url)) {
                    seen.add(ep.url);
                    episodes.push(ep);
                }
            }
            const newCursor = result.nextCursor;
            hasMore = result.hasMore && newCursor !== cursor && !!newCursor;
            cursor = newCursor;
        }

        const isSpecial = (name) => {
            const base = name.split(" - ")[0];
            return /s\d+/i.test(base) || /special|recap/i.test(base);
        };
        const specials = episodes.filter((e) => isSpecial(e.title)).sort((a, b) => b.number - a.number);
        const regulars = episodes.filter((e) => !isSpecial(e.title)).sort((a, b) => b.number - a.number);

        console.log("[anizone] findEpisodes() total:", episodes.length, "specials:", specials.length, "regulars:", regulars.length);
        return [...specials, ...regulars];
    }

    async findEpisodeServer(episodeId, server, category = "sub") {
        console.log("[anizone] findEpisodeServer()", episodeId, server, category);
        const res = await fetchRetry(episodeId);
        console.log("[anizone] findEpisodeServer status", res.status);
        const html = await res.text();
        const $ = parseHTML(html);

        const buttons = toArray($('button[wire\\:click*="setVideo"]'));
        console.log("[anizone] findEpisodeServer server buttons found:", buttons.length);

        const slotIndex = Math.max(0, (parseInt(server, 10) || 1) - 1);
        let chosen = buttons[slotIndex];
        if (!chosen) chosen = buttons.find((b) => b.attr("disabled") != null) || buttons[0];
        console.log("[anizone] findEpisodeServer chosen button disabled:", chosen?.attr("disabled") != null);

        let workingDoc = $;
        if (chosen && chosen.attr("disabled") == null) {
            const m = /setVideo\(['"]?(\d+)['"]?\)/.exec(chosen.attr("wire:click") || "");
            const videoId = m ? parseInt(m[1], 10) : 0;
            console.log("[anizone] findEpisodeServer switching to videoId", videoId);
            const listState = { snapshot: getSnapshot($), token: getCsrf($), cookies: cookieHeader(res), slug: new URL(episodeId).pathname };
            const result = await livewireCall(listState, [
                { method: "setVideo", params: [videoId] },
            ]);
            workingDoc = result.$;
        }

        const vidXData = workingDoc('[x-data*=vidstackPlayer]').attr("x-data") || "";
        const vm = /JSON\.parse\('((?:[^'\\]|\\.)*)'\)/.exec(vidXData);
        let vidstack = null;
        if (vm) {
            try {
                vidstack = JSON.parse(unescapeXData(vm[1]));
            } catch (e) {
                console.log("[anizone] findEpisodeServer vidstack parse failed:", e?.message);
            }
        } else {
            console.log("[anizone] findEpisodeServer: no vidstackPlayer x-data found");
        }

        const sourceUrl = vidstack?.src || workingDoc("media-player").attr("src");
        console.log("[anizone] findEpisodeServer sourceUrl:", sourceUrl);
        if (!sourceUrl) throw new Error("Could not find a video source on this episode page");

        const rawSubs = vidstack?.subtitles || [];
        const subtitles = rawSubs.map((s, i) => ({
            id: String(i),
            url: (s.file || "").replace(/\\\//g, "/"),
            language: s.title || `Track ${i + 1}`,
            is_default: i === 0,
        }));
        console.log("[anizone] findEpisodeServer subtitles:", subtitles.length);

        return {
            headers: { Referer: `${BASE}/` },
            source: { url: sourceUrl, subtitles, chapters: [] },
        };
    }
}