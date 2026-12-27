const db = require('./db');
const helper = require('../helper');
const config = require('../config');
const { getCurrentName } = require('./admin-names');
const { CATEGORY_WEIGHTS } = require('./category');

// What `sort` accepts in getbypage.
const SORTS = {
    name: 'i.name',
    videos: 'quantity DESC, i.name'
};

const TOP_CATEGORIES = 8;
const RELATED_IDOLS = 8;
// A video together says more than any category in common (those weigh from 0.7 to about 4).
const SHARED_VIDEO_WEIGHT = 10;

async function getRandomByLimit(limit = 1) {
    const rows = await db.query(
        `SELECT i.*, count(ji.idol_id) as quantity FROM jav.idol i JOIN jav_idol ji on ji.idol_id = i.id JOIN jav.jav j on j.id = ji.jav_id and j.hide = 0 GROUP by i.id order by RAND() LIMIT 0,?`,
        [helper.toInt(limit, 1, 1, 100)]
    );
    return{
        Response: helper.emptyOrRows(rows)
    }
}

/** Idols with published videos. `q`: words that the name must have, in any order. */
async function getbypage(page = 1, sort = 'name', q = '') {
    const offset = helper.getOffset(page, config.listPerPageIdols);
    const orderBy = Object.hasOwn(SORTS, sort) ? SORTS[sort] : SORTS.name;

    const words = String(q).trim().split(/\s+/).filter(Boolean).slice(0, 10);
    const params = words.map(word => `%${word.replace(/[\\%_]/g, '\\$&')}%`);
    const from = `FROM jav.idol i JOIN jav.jav_idol ji ON ji.idol_id = i.id JOIN jav.jav j ON j.id = ji.jav_id AND j.hide = 0
        ${words.length ? 'WHERE ' + words.map(() => 'i.name LIKE ?').join(' AND ') : ''}`;

    const rows = await db.query(
        `SELECT i.*, COUNT(*) AS quantity ${from} GROUP BY i.id ORDER BY i.name = ?, ${orderBy} LIMIT ?,?`,
        [...params, config.unknownIdol, offset, config.listPerPageIdols]
    );
    const [{ total }] = await db.query(`SELECT COUNT(DISTINCT i.id) AS total ${from}`, params);

    const pagesData = helper.getCountPages(page,config.listPerPageIdols,total);

    return {
        Response:{
            Idols: helper.emptyOrRows(rows),
            total,
            page: page,
            nextPage: pagesData.nextPage,
            lastPage: pagesData.lastPage
        }
    }
}

async function getTopCategories(idolId) {
    return db.query(
        `SELECT c.id, c.name, COUNT(*) AS countJav FROM jav.jav_idol ji
        JOIN jav.jav j ON j.id = ji.jav_id AND j.hide = 0
        JOIN jav.jav_category jc ON jc.jav_id = j.id JOIN jav.category c ON c.id = jc.category_id
        WHERE ji.idol_id = ? GROUP BY c.id ORDER BY countJav DESC, c.name LIMIT ?`,
        [idolId, TOP_CATEGORIES]
    );
}

/**
 * Idols who share videos with this one, then those whose videos have the same categories,
 * completed with the ones who have most videos.
 */
async function getRelatedIdols(idolId) {
    return db.query(
        `WITH published AS (
            SELECT ji.idol_id, ji.jav_id FROM jav.jav_idol ji JOIN jav.jav j ON j.id = ji.jav_id AND j.hide = 0
        ), idol_category AS (
            SELECT DISTINCT p.idol_id, jc.category_id FROM published p JOIN jav.jav_category jc ON jc.jav_id = p.jav_id
        ), points AS (
            SELECT other.idol_id, ? AS weight
            FROM published me JOIN published other ON other.jav_id = me.jav_id WHERE me.idol_id = ?
            UNION ALL
            SELECT other.idol_id, w.weight
            FROM idol_category me JOIN idol_category other ON other.category_id = me.category_id
            JOIN ${CATEGORY_WEIGHTS} w ON w.category_id = me.category_id WHERE me.idol_id = ?
        )
        SELECT i.id, i.name, i.poster, videos.quantity
        FROM jav.idol i
        JOIN (SELECT idol_id, COUNT(*) AS quantity FROM published GROUP BY idol_id) videos ON videos.idol_id = i.id
        LEFT JOIN (SELECT idol_id, SUM(weight) AS score FROM points GROUP BY idol_id) likeness ON likeness.idol_id = i.id
        WHERE i.id <> ? AND i.name <> ?
        ORDER BY COALESCE(likeness.score, 0) DESC, videos.quantity DESC, i.name LIMIT ?`,
        [SHARED_VIDEO_WEIGHT, idolId, idolId, idolId, config.unknownIdol, RELATED_IDOLS]
    );
}

/** Videos of an idol, by her name or a former one. */
async function getJavByIdol(page = 1, name = '') {
    name = await getCurrentName('idols', String(name)) ?? String(name);
    const offset = helper.getOffset(page, config.listPerPageScenes);

    const rows = await db.query(
        `SELECT * FROM jav.jav j join jav.jav_idol ji on j.id = ji.jav_id where j.hide = 0 and ji.idol_id = (SELECT id FROM jav.idol i where i.name = ?) order by j.release_date desc LIMIT ?,?`,
        [name, offset, config.listPerPageScenes]
    );

    const rows2 = await db.query(
        `SELECT * FROM idol i where i.name = ?`,
        [name]
    );

    const [{ total }] = await db.query(
        `SELECT COUNT(*) AS total FROM jav.jav j join jav.jav_idol ji on j.id = ji.jav_id where j.hide = 0 and ji.idol_id = (SELECT id FROM jav.idol i where i.name = ?)`,
        [name]
    );

    const idol = rows2[0];
    const [categories, related] = idol
        ? await Promise.all([
            getTopCategories(idol.id),
            // "Unknown/Amateur" is many people: nobody is related to it.
            idol.name === config.unknownIdol ? [] : getRelatedIdols(idol.id)
        ])
        : [[], []];

    const pagesData = helper.getCountPages(page,config.listPerPageScenes,total);

    return {
        Response:{
            Idol: helper.emptyOrRows(idol),
            Categories: categories,
            Related: related,
            total,
            Javs: helper.emptyOrRows(rows),
            page: page,
            nextPage: pagesData.nextPage,
            lastPage: pagesData.lastPage
        }

    }
}

async function getAll() {
    const rows = await db.query(
        `SELECT * FROM jav.idol i order by i.name`
    );

    return {
        Response: helper.emptyOrRows(rows)
    }
}

module.exports = {
    getRandomByLimit,
    getbypage,
    getJavByIdol,
    getAll,
}
