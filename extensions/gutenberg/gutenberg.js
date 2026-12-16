// Project Gutenberg, scraped from gutenberg.org (Gutendex, the unofficial API, times out on
// uncached queries). Each book is one HTML file, split into chapters by its h2/h3 headings.

const SITE = "https://www.gutenberg.org";

const LANGUAGES = [
    ["Any", ""], ["English", "en"], ["French", "fr"], ["German", "de"], ["Spanish", "es"], ["Italian", "it"],
    ["Portuguese", "pt"], ["Dutch", "nl"], ["Finnish", "fi"], ["Swedish", "sv"], ["Danish", "da"],
    ["Norwegian", "no"], ["Latin", "la"], ["Greek", "el"], ["Russian", "ru"], ["Polish", "pl"],
    ["Hungarian", "hu"], ["Esperanto", "eo"], ["Catalan", "ca"], ["Tagalog", "tl"],
    ["Chinese", "zh"], ["Japanese", "ja"],
].map(([label, value]) => ({ label, value }));

const TOPICS = [
    "Fiction", "Adventure", "Science fiction", "Fantasy", "Mystery", "Detective", "Horror",
    "Gothic", "Love stories", "Humorous", "Short stories", "Juvenile", "Fairy tales", "Historical fiction",
    "War", "Sea stories", "Western", "Poetry", "Drama", "Philosophy", "History", "Biography",
].map((t) => ({ label: t, value: t.toLowerCase() }));

const SORTS = [
    { label: "Most popular", value: "downloads" },
    { label: "Newest additions", value: "release_date" },
    { label: "Title", value: "title" },
    { label: "Random", value: "random" },
];

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function fetchText(url, accept = "text/html") {
    let last = "";
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const res = await fetch(url, { headers: { Accept: accept } });
            if (res.ok) return await res.text();
            last = `HTTP ${res.status}`;
            if (res.status === 404) break;
        } catch (e) {
            last = e?.message || String(e);
        }
    }
    throw new Error(`${last} on ${url}`);
}

const coverUrl = (id) => `${SITE}/cache/epub/${id}/pg${id}.cover.medium.jpg`;

// "Austen, Jane" -> "Jane Austen"
function authorName(name) {
    const parts = (name || "").split(",").map((s) => s.trim()).filter(Boolean);
    return parts.length === 2 ? `${parts[1]} ${parts[0]}` : parts.join(", ");
}

// ─── Book splitting ──────────────────────────────────────────────────────────

async function loadSections(id) {
    let html;
    try {
        html = await fetchText(`${SITE}/cache/epub/${id}/pg${id}-images.html`);
    } catch (e) {
        html = await fetchText(`${SITE}/ebooks/${id}.html.images`);
    }
    const sections = splitBook(parseHTML(html), id);
    if (!sections.length) throw new Error("This book has no readable HTML text");
    return sections;
}

const squash = (t) => (t || "").replace(/\s+/g, " ").trim();

function headingTitle(h) {
    let visible = h.text();
    for (const caption of h.find(".caption")) visible = visible.replace(caption.text(), "");
    visible = squash(visible);
    if (visible) return visible;
    const anchor = h.find("a[id], a[name]")[0];
    const name = anchor && (anchor.attr("id") || anchor.attr("name"));
    if (name) return name.replace(/[_-]+/g, " ").trim();
    return squash(h.find("img[alt]").attr("alt"));
}

// Strips the license boilerplate and things that don't work in the reader, in place.
function cleanBook($, id) {
    $("#pg-header, #pg-footer, .pagenum, script, style").remove();
    $('a[href^="#"]').unwrap(); // footnote and contents links point inside the whole book
    const base = `${SITE}/cache/epub/${id}/`;
    for (const img of $("img[src]")) {
        const src = img.attr("src");
        if (!/^(https?|data):/i.test(src)) img.attr("src", new URL(src, base).href);
    }
}

const SKIP_TITLES = /^(contents|table of contents|list of illustrations|illustrations)\.?$/i;
const BYLINE = /^(by|por|par|von|di|de|af|door)\s/i;

function splitBook($, id) {
    cleanBook($, id);
    const body = $("body")[0];
    if (!body) return [];

    const h2 = $("body h2").length;
    const h3 = $("body h3").length;
    // Part/book headings in h2 with chapters in h3: split on both and merge the empty parts.
    const sel = h2 >= 2 && h3 <= h2 ? "h2" : h3 >= 2 ? "h2, h3" : h2 >= 1 ? "h2" : null;
    const headings = sel ? Array.from($(`body ${sel}`)) : [];

    // Walking stops at a heading and descends into anything holding one.
    const stops = new Set(headings.map((h) => h._h));
    const holders = new Set();
    for (const h of headings) for (const p of h.parents()) holders.add(p._h);

    // Everything from `first` up to the next stop, in document order.
    function collect(first) {
        let html = "", text = 0;
        let cur = first, last = null;
        for (;;) {
            while (!cur) {
                last = last && last.parent()[0];
                if (!last || last._h === body._h) return { html, text };
                cur = last.nextNode();
            }
            if (stops.has(cur._h)) return { html, text };
            if (holders.has(cur._h)) {
                last = cur;
                cur = cur.contents()[0] ?? null;
                continue;
            }
            html += cur.outer() ?? "";
            text += squash(cur.text()).length;
            last = cur;
            cur = cur.nextNode();
        }
    }
    // first node after `node`, climbing out of its parents if it is the last child
    const after = (node) => {
        for (let n = node; n && n._h !== body._h; n = n.parent()[0]) {
            const next = n.nextNode();
            if (next) return next;
        }
        return null;
    };

    const raw = [];
    const opening = collect(body.contents()[0] ?? null);
    if (!headings.length) return opening.html.trim() ? [{ title: "Full text", html: opening.html }] : [];
    if (opening.text > 1500) raw.push({ title: "Opening", ...opening });
    for (const h of headings) {
        const title = headingTitle(h);
        const rest = collect(after(h));
        raw.push({ title, html: h.outer() + rest.html, text: rest.text, heading: true });
    }

    const out = [];
    let pending = null; // short sections (part titles, bylines) carried into the next one
    for (const s of raw) {
        if (!s.heading) { out.push(s); continue; }
        if (SKIP_TITLES.test(s.title)) continue;
        if (s.text < 300) {
            pending = pending ? { title: BYLINE.test(pending.title) ? s.title : `${pending.title} — ${s.title}`, html: pending.html + s.html } : s;
            continue;
        }
        if (pending) {
            if (pending.title.length <= 40 && !BYLINE.test(pending.title)) s.title = `${pending.title} — ${s.title}`;
            s.html = pending.html + s.html;
            pending = null;
        }
        out.push(s);
    }
    if (pending) out.push(pending);

    return out.map((s, i) => ({ title: s.title || `Section ${i + 1}`, html: s.html.trim() }));
}

// ─── Extension ───────────────────────────────────────────────────────────────

class GutenbergExtension extends Novel {

    async getFilters() {
        return {
            sort: { label: "Sort", type: "select", options: SORTS },
            language: { label: "Language", type: "select", options: LANGUAGES },
            topic: { label: "Subject", type: "select", options: [{ label: "Any", value: "" }, ...TOPICS] },
        };
    }

    async search(query, filters, page) {
        const n = Math.max(1, page | 0);
        const f = filters || {};
        const terms = [(query || "").trim()];
        if (f.language) terms.push(`l.${f.language}`);
        if (f.topic) terms.push(`s.${f.topic}`);
        const q = terms.filter(Boolean).join(" ");

        const p = new URLSearchParams({ sort_order: f.sort || "downloads", start_index: String((n - 1) * 25 + 1) });
        if (q) p.set("query", q);
        const $ = parseHTML(await fetchText(`${SITE}/ebooks/search/?${p}`));
        const out = [];
        for (const li of $("li.booklink")) {
            const id = (/\/ebooks\/(\d+)/.exec(li.find("a.link").attr("href") || "") || [])[1];
            if (!id) continue;
            out.push({
                id,
                title: li.find(".title").text().trim() || id,
                image: coverUrl(id),
                url: `${SITE}/ebooks/${id}`,
            });
        }
        return out;
    }

    async getMetadata(id) {
        const $ = parseHTML(await fetchText(`${SITE}/ebooks/${id}`));
        const subjects = $('td[property="dcterms:subject"] a').map((a) => squash(a.text()).split(" -- ")[0]);
        const authors = $('a[itemprop="creator"]')
            .map((a) => authorName(squash(a.text()).replace(/,\s*(BCE?\s*)?\d*\??\s*-\s*\d*\??(\s*BCE?)?$/i, "")));
        // the summary is split around a "Read more" toggle whose labels are part of the text
        let summary = squash($(".summary-text-container .readmore-container").text());
        const toggle = squash($('.summary-text-container label[for="toggle"]').text());
        if (toggle && summary.includes(toggle)) summary = summary.slice(0, summary.indexOf(toggle)).trim();
        summary = summary.replace(/\s*\(This is an automatically generated summary\.\)\s*$/, "") || null;
        const year = Number((/(\d{4})/.exec($("tr:contains(Original Publication) td").text()) || [])[1]) || null;
        const title = squash($('td[itemprop="headline"]').text());
        return {
            title: title || `Gutenberg #${id}`,
            synopsis: [authors.length ? `By ${authors.join(", ")}` : null, summary].filter(Boolean).join("\n\n") || null,
            image: coverUrl(id),
            eps_or_chapters: null,
            rating: null,
            year,
            genres: [...new Set(subjects)],
            nsfw: false,
            anilist_id: null,
            mal_id: null,
            external_ids: {},
            url: `${SITE}/ebooks/${id}`,
        };
    }

    async findChapters(contentId) {
        const sections = await loadSections(String(contentId));
        return sections.map((s, i) => ({
            id: `${contentId}:${i}`,
            title: s.title,
            number: i + 1,
            index: i,
        }));
    }

    async findChapterPages(chapterId) {
        const [id, idx] = String(chapterId).split(":");
        const sections = await loadSections(id);
        const s = sections[Number(idx)];
        if (!s) throw new Error(`Section ${idx} not found in book ${id}`);
        return s.html;
    }
}
