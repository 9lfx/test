class Nyaa extends Torrent {
    async getFilters() {
        return {
            category: {
                label: "Category",
                type: "select",
                options: [
                    { value: "1_2", label: "Anime - English" },
                    { value: "1_3", label: "Anime - Non-English" },
                    { value: "1_4", label: "Anime - Raw" },
                    { value: "1_1", label: "Anime - Music Video" },
                ],
            },
        };
    }

    async search(query, filters, page) {
        const category = (filters && filters.category) || "1_2";
        const url = this._buildURL(query, category, page);

        const res = await fetch(url);
        const rssText = await res.text();
        const raw = this._parseRSSFeed(rssText);

        return raw.map((t) => this._toTorrentResult(t));
    }

    // id is the nyaa info-page URL (the RSS <guid>), stashed as-is in the
    // search result's `id` field, so we can refetch it here on demand —
    // nyaa's RSS never includes the magnet link directly.
    async getMagnet(id) {
        const res = await fetch(id);
        const html = await res.text();

        const match = html.match(/href="(magnet:[^"]+)"/);
        if (!match) throw new Error(`[Nyaa] magnet link not found on page: ${id}`);

        return match[1];
    }

    _buildURL(query, category, page) {
        const p = page && page > 1 ? `&p=${page}` : "";
        return `https://nyaa.si/?page=rss&q=${encodeURIComponent(query)}&c=${category}&f=0&s=seeders&o=desc${p}`;
    }

    _parseRSSFeed(rssText) {
        const torrents = [];

        const getTag = (xml, tag) => {
            const m = xml.match(new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`));
            return m ? m[1].trim() : "";
        };
        const getNyaaTag = (xml, tag) => {
            const m = xml.match(new RegExp(`<nyaa:${tag}[^>]*>([^<]*)</nyaa:${tag}>`));
            return m ? m[1].trim() : "";
        };

        const itemRe = /<item>([\s\S]*?)<\/item>/g;
        let m;
        while ((m = itemRe.exec(rssText)) !== null) {
            const item = m[1];
            const name = getTag(item, "title");
            if (!name) continue;

            torrents.push({
                name,
                guid: getTag(item, "guid"),
                pubDate: getTag(item, "pubDate"),
                seeders: getNyaaTag(item, "seeders"),
                leechers: getNyaaTag(item, "leechers"),
                infoHash: getNyaaTag(item, "infoHash"),
                size: getNyaaTag(item, "size"),
            });
        }

        return torrents;
    }

    _toTorrentResult(t) {
        const resMatch = t.name.match(/\b(360|480|720|1080|2160)p\b/i);
        const groupMatch = t.name.match(/^\[([^\]]+)]/);
        const rangeMatch = t.name.match(/(?:^|[\s[(])0*(\d{1,3})\s*[-~]\s*0*(\d{1,3})(?:[\s\])]|$)/);
        const epMatch = t.name.match(/\bE(?:P)?0*(\d{1,4})\b/i);

        const isBatch =
            /\bbatch\b/i.test(t.name) ||
            /\bcomplete\s+series\b/i.test(t.name) ||
            (rangeMatch && parseInt(rangeMatch[2]) > parseInt(rangeMatch[1]));

        let sizeBytes = null;
        const sizeMatch = t.size.match(/([\d.]+)\s*([KMGT]?i?B)/i);
        if (sizeMatch) {
            const sz = parseFloat(sizeMatch[1]);
            const unit = sizeMatch[2].toUpperCase();
            const base = unit.endsWith("IB") ? 1024 : 1000;
            const pow = unit.startsWith("T") ? 4 : unit.startsWith("G") ? 3 : unit.startsWith("M") ? 2 : 1;
            sizeBytes = Math.round(sz * Math.pow(base, pow));
        }

        let date = null;
        const parsed = new Date(t.pubDate);
        if (!isNaN(parsed.getTime())) date = parsed.toISOString();

        return {
            id: t.guid,
            title: t.name,
            magnet: null, // resolved lazily via getMagnet(id)
            size: t.size || null,
            sizeBytes,
            seeders: parseInt(t.seeders) || 0,
            leechers: parseInt(t.leechers) || 0,
            isBatch: !!isBatch,
            releaseGroup: groupMatch ? groupMatch[1] : null,
            resolution: resMatch ? `${resMatch[1]}p` : null,
            episodeNumber: !isBatch && epMatch ? parseInt(epMatch[1]) : null,
            infoHash: t.infoHash || null,
            date,
        };
    }
}