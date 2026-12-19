const db = require('./db');
const helper = require('../helper');
const config = require('../config');

// `j.*` and not `*`: the id of the joined category or idol would replace the id of the video.
const BY_CODE = 'SELECT j.* FROM jav.jav j WHERE j.hide = 0 AND j.code LIKE ?';
const BY_TITLE = 'SELECT j.* FROM jav.jav j WHERE j.hide = 0 AND j.title LIKE ?';
const BY_CATEGORY = `SELECT j.* FROM jav.jav j JOIN jav.jav_category jc ON j.id = jc.jav_id
    JOIN jav.category c ON c.id = jc.category_id WHERE j.hide = 0 AND c.name LIKE ?`;

// "Mikami Yua" is found by the start of any of her names, in any order.
const IDOL_WORD = "CONCAT(' ', i.name) LIKE ?";
const byIdol = words => `SELECT DISTINCT j.* FROM jav.jav j JOIN jav.jav_idol ji ON j.id = ji.jav_id
    JOIN jav.idol i ON i.id = ji.idol_id WHERE j.hide = 0 AND ${words.map(() => IDOL_WORD).join(' AND ')}`;

const escapeLike = text => text.replace(/[\\%_]/g, '\\$&');

/**
 * Videos that match any of the words, in this order: those of an idol whose name has all of
 * them, then by code, title, category and idol.
 */
async function getSearch(keyword = '', page = 1) {
    const words = String(keyword).split(/\s+/).filter(Boolean).map(escapeLike);
    const searches = [];
    if (words.length) {
        searches.push([byIdol(words), words.map(word => `% ${word}%`)]);
        searches.push(...words.map(word => [BY_CODE, [`%${word}%`]]));
        searches.push(...words.map(word => [BY_TITLE, [`%${word}%`]]));
        searches.push(...words.map(word => [BY_CATEGORY, [word]]));
        searches.push(...words.map(word => [byIdol([word]), [`% ${word}%`]]));
    }

    const found = new Map();
    for (const [sql, params] of searches) {
        for (const row of await db.query(sql, params)) {
            if (!found.has(row.id)) found.set(row.id, row);
        }
    }
    const rows = [...found.values()];

    const pagesData = helper.getCountPages(page, config.listPerPageScenes, rows.length);
    const offset = helper.getOffset(page, config.listPerPageScenes);

    return {
        Response:{
            Javs: rows.slice(offset, offset + config.listPerPageScenes),
            page: page,
            nextPage: pagesData.nextPage,
            lastPage: pagesData.lastPage
        }
    }
}

module.exports = {
    getSearch
}
