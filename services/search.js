const db = require('./db');
const helper = require('../helper');
const config = require('../config');
const { buildIndex, searchIndex, suggestIndex } = require('./search-rank');

// Each process keeps the published catalogue in memory, so a change takes up to this long
// to be found. A video hidden meanwhile is never returned: its row is read again, and if it
// is gone the index is too.
const INDEX_TTL = 60 * 1000;

let cached = { index: null, expires: 0 };

async function loadIndex() {
    const [videos, idols, categories] = await Promise.all([
        db.query('SELECT id, code, title, release_date FROM jav.jav WHERE hide = 0'),
        db.query('SELECT ji.jav_id, i.id, i.name FROM jav.jav_idol ji JOIN jav.idol i ON i.id = ji.idol_id'),
        db.query('SELECT jc.jav_id, c.id, c.name FROM jav.jav_category jc JOIN jav.category c ON c.id = jc.category_id')
    ]);
    return buildIndex(videos, idols, categories);
}

/** The index, as a promise shared by the searches that arrive while it loads. */
function getIndex() {
    if (!cached.index || Date.now() > cached.expires) {
        const index = loadIndex();
        cached = { index, expires: Date.now() + INDEX_TTL };
        index.catch(() => {
            if (cached.index === index) cached = { index: null, expires: 0 };
        });
    }
    return cached.index;
}

/**
 * Videos that match every word in their code, idols, categories or title, the best first, and after
 * them those that match some (see search-rank.js; `matchesAll` tells them apart), with the idols
 * and categories that the search names.
 */
async function getSearch(keyword = '', page = 1, retry = true) {
    const { videos, complete, idols, categories, partial, corrected } = searchIndex(await getIndex(), keyword);

    const offset = helper.getOffset(page, config.listPerPageScenes);
    const shown = videos.slice(offset, offset + config.listPerPageScenes);
    const rows = shown.length
        ? await db.query('SELECT * FROM jav.jav WHERE hide = 0 AND id IN (?)', [shown.map(video => video.id)])
        : [];
    if (rows.length < shown.length && retry) {
        cached = { index: null, expires: 0 };
        return getSearch(keyword, page, false);
    }
    const completeIds = new Set(videos.slice(0, complete).map(video => video.id));
    const byId = new Map(rows.map(row => [row.id, row]));

    const pagesData = helper.getCountPages(page, config.listPerPageScenes, videos.length);

    return {
        Response:{
            Javs: shown.filter(({ id }) => byId.has(id)).map(video => ({
                ...byId.get(video.id),
                idols: video.idols.map(({ id, name }) => ({ id, name })),
                matchesAll: completeIds.has(video.id)
            })),
            Idols: idols,
            Categories: categories,
            total: videos.length,
            complete,
            partial,
            corrected,
            page: page,
            nextPage: pagesData.nextPage,
            lastPage: pagesData.lastPage
        }
    }
}

const MAX_SUGGESTED = 4; // of each kind

/** A few videos, idols and categories for what is being typed in the search box. */
async function getSuggestions(keyword = '') {
    const found = suggestIndex(await getIndex(), keyword);
    const [videos, idols] = await Promise.all([
        suggested('SELECT id, code, title, poster FROM jav.jav WHERE hide = 0 AND id IN (?)', found.videos),
        suggested('SELECT id, name, poster FROM jav.idol WHERE id IN (?)', found.idols)
    ]);
    return {
        Response: {
            Javs: videos,
            Idols: idols,
            Categories: found.categories.slice(0, MAX_SUGGESTED),
            total: found.total
        }
    };
}

/** The rows of the first items, in their order. */
async function suggested(sql, items) {
    const ids = items.slice(0, MAX_SUGGESTED).map(({ id }) => id);
    if (!ids.length) return [];
    const byId = new Map((await db.query(sql, [ids])).map(row => [row.id, row]));
    return ids.filter(id => byId.has(id)).map(id => byId.get(id));
}

module.exports = {
    getSearch,
    getSuggestions
}
