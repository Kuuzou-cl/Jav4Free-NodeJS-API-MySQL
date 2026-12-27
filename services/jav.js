const db = require('./db');
const helper = require('../helper');
const config = require('../config');
const { CATEGORY_WEIGHTS } = require('./category');
const { getCurrentName } = require('./admin-names');

const MAX_HISTORY = 100; // the website keeps no more
const TASTE_VIDEOS = 20; // the last watched ones say what to recommend

async function attachCardRelations(rows) {
    for (let index = 0; index < rows.length; index++) {
        let rows_categories = await db.query(
            `select id, name from jav.category c join jav.jav_category jc on c.id = jc.category_id where jc.jav_id = ? ORDER BY RAND() limit 0,4`,
            [rows[index].id]
        );
        rows[index].categories = helper.emptyOrRows(rows_categories);
        let rows_idols = await db.query(
            `select id, name from jav.idol i join jav.jav_idol ji on i.id = ji.idol_id where ji.jav_id = ? ORDER BY RAND() limit 1`,
            [rows[index].id]
        );
        rows[index].idols = helper.emptyOrRows(rows_idols);
    }
    return rows;
}

/** Adds all their idols to the videos. */
async function attachIdols(rows) {
    const idols = rows.length
        ? await db.query(
            'SELECT ji.jav_id, i.id, i.name FROM jav.jav_idol ji JOIN jav.idol i ON i.id = ji.idol_id WHERE ji.jav_id IN (?)',
            [rows.map(row => row.id)]
        )
        : [];
    return rows.map(row => ({
        ...row,
        idols: idols.filter(idol => idol.jav_id === row.id).map(({ id, name }) => ({ id, name }))
    }));
}

//v3
async function getJavByLatest(limit = 2, order = 'release_date') {
    let rows = await db.query(
        `select * from jav.jav j where j.hide = 0 and poster is not null and title is not null order by ${helper.orderColumn(order, 'release_date')} desc limit 0,?`,
        [helper.toInt(limit, 2, 1, 100)]
    );

    rows = await attachCardRelations(helper.emptyOrRows(rows));

    return {
        Response: helper.emptyOrRows(rows)
    }
}

async function getJavByCode(code = 0) {

    const rowsJav = await db.query(
        `SELECT * FROM jav j where j.code = ? and j.hide = 0`,
        [code]
    );

    if (rowsJav[0]) {
        const javId = rowsJav[0].id;
        const rowsCategories = await db.query(
            `SELECT * from category c join jav_category jc on c.id = jc.category_id where jc.jav_id = ?`,
            [javId]
        );
        rowsJav[0].categories = helper.emptyOrRows(rowsCategories);
        const rowsIdols = await db.query(
            `SELECT * from idol i join jav_idol ji on ji.idol_id = i.id WHERE ji.jav_id = ?`,
            [javId]
        );
        rowsJav[0].idols = helper.emptyOrRows(rowsIdols);
    }

    return {
        Response: helper.emptyOrRows(rowsJav[0])
    }
}

async function getJavByRand(limit = 2) {
    let rows = await db.query(
        `select * from jav.jav j where j.hide = 0 and poster is not null and title is not null order BY RAND() limit 0,?`,
        [helper.toInt(limit, 2, 1, 100)]
    );

    rows = await attachCardRelations(helper.emptyOrRows(rows));

    return {
        Response: helper.emptyOrRows(rows)
    }
}

/**
 * Videos to watch after `code`: those of the same idols first, then those with the most
 * categories in common (the rare ones count more), completed with the newest.
 */
async function getRelatedJavs(code = '', limit = 8) {
    const [jav] = await db.query('SELECT id FROM jav.jav WHERE code = ? AND hide = 0', [String(code)]);
    if (!jav) {
        return { Response: [] };
    }

    const rows = await db.query(
        `SELECT j.* FROM jav.jav j
        LEFT JOIN (
            SELECT other.jav_id, COUNT(*) AS shared FROM jav.jav_idol me
            JOIN jav.jav_idol other ON other.idol_id = me.idol_id JOIN jav.idol i ON i.id = me.idol_id
            WHERE me.jav_id = ? AND i.name <> ? GROUP BY other.jav_id
        ) idols ON idols.jav_id = j.id
        LEFT JOIN (
            SELECT other.jav_id, SUM(w.weight) AS score FROM jav.jav_category me
            JOIN jav.jav_category other ON other.category_id = me.category_id
            JOIN ${CATEGORY_WEIGHTS} w ON w.category_id = me.category_id
            WHERE me.jav_id = ? GROUP BY other.jav_id
        ) categories ON categories.jav_id = j.id
        WHERE j.hide = 0 AND j.id <> ?
        ORDER BY COALESCE(idols.shared, 0) DESC, COALESCE(categories.score, 0) DESC, j.release_date DESC, j.id DESC
        LIMIT ?`,
        [jav.id, config.unknownIdol, jav.id, jav.id, helper.toInt(limit, 8, 1, 100)]
    );

    return { Response: await attachIdols(rows) };
}

/**
 * Videos for someone who watched `history` (ids, the last watched first), without those already
 * watched: first the ones that share idols and categories with it, then only categories, then
 * only idols. In each group, the idols and categories watched the most count more.
 */
async function getRecommendedJavs(history = [], limit = 5) {
    const watched = (Array.isArray(history) ? history : [])
        .map(id => parseInt(id, 10))
        .filter(Number.isFinite)
        .slice(0, MAX_HISTORY);
    if (!watched.length) {
        return { Response: [] };
    }
    const recent = watched.slice(0, TASTE_VIDEOS);

    const rows = await db.query(
        `SELECT j.* FROM jav.jav j
        LEFT JOIN (
            SELECT other.jav_id, COUNT(*) AS shared FROM jav.jav_idol me
            JOIN jav.jav_idol other ON other.idol_id = me.idol_id JOIN jav.idol i ON i.id = me.idol_id
            WHERE me.jav_id IN (?) AND i.name <> ? GROUP BY other.jav_id
        ) idols ON idols.jav_id = j.id
        LEFT JOIN (
            SELECT other.jav_id, SUM(w.weight) AS score FROM jav.jav_category me
            JOIN jav.jav_category other ON other.category_id = me.category_id
            JOIN ${CATEGORY_WEIGHTS} w ON w.category_id = me.category_id
            WHERE me.jav_id IN (?) GROUP BY other.jav_id
        ) categories ON categories.jav_id = j.id
        WHERE j.hide = 0 AND j.poster IS NOT NULL AND j.title IS NOT NULL AND j.id NOT IN (?)
            AND (idols.jav_id IS NOT NULL OR categories.jav_id IS NOT NULL)
        ORDER BY CASE WHEN categories.jav_id IS NULL THEN 3 WHEN idols.jav_id IS NULL THEN 2 ELSE 1 END,
            COALESCE(idols.shared, 0) DESC, COALESCE(categories.score, 0) DESC, j.release_date DESC, j.id DESC
        LIMIT ?`,
        [recent, config.unknownIdol, recent, watched, helper.toInt(limit, 5, 1, 100)]
    );

    return { Response: await attachIdols(rows) };
}

/** Everything that has a page of its own, for the website's sitemap. */
async function getSitemap() {
    const published = (table, column) => db.query(
        `SELECT x.name FROM jav.${table} x WHERE EXISTS (
            SELECT 1 FROM jav.jav_${table} r JOIN jav.jav j ON j.id = r.jav_id AND j.hide = 0 WHERE r.${column} = x.id
        ) ORDER BY x.name`
    );
    const [javs, idols, categories] = await Promise.all([
        db.query('SELECT code FROM jav.jav WHERE hide = 0 ORDER BY id DESC'),
        published('idol', 'idol_id'),
        published('category', 'category_id')
    ]);
    return {
        Response: {
            Javs: javs.map(({ code }) => code),
            Idols: idols.map(({ name }) => name),
            Categories: categories.map(({ name }) => name)
        }
    };
}

const MAX_FILTER_CATEGORIES = 5;

/** The filters of the list with the names of now: a category or idol may come by a former one. */
async function readFilters({ category = [], idol = '', year = '' }) {
    const asked = [category].flat().map(name => String(name).trim()).filter(Boolean).slice(0, MAX_FILTER_CATEGORIES);
    const categories = await Promise.all(asked.map(async name => await getCurrentName('categories', name) ?? name));
    idol = String(idol).trim();
    return {
        categories: [...new Set(categories)],
        idol: idol && (await getCurrentName('idols', idol) ?? idol),
        year: /^\d{4}$/.test(year) ? Number(year) : null
    };
}

/** WHERE of the published videos (`j`) that meet every filter, with its parameters. */
function whereFilters({ categories = [], idol = '', year = null }) {
    const conditions = ['j.hide = 0'];
    const params = [];
    for (const name of categories) {
        conditions.push(`EXISTS (SELECT 1 FROM jav.jav_category fc JOIN jav.category f ON f.id = fc.category_id WHERE fc.jav_id = j.id AND f.name = ?)`);
        params.push(name);
    }
    if (idol) {
        conditions.push(`EXISTS (SELECT 1 FROM jav.jav_idol fi JOIN jav.idol f ON f.id = fi.idol_id WHERE fi.jav_id = j.id AND f.name = ?)`);
        params.push(idol);
    }
    if (year) {
        conditions.push('j.release_date >= ? AND j.release_date < ?');
        params.push(`${year}-01-01`, `${year + 1}-01-01`);
    }
    return { where: `WHERE ${conditions.join(' AND ')}`, params };
}

/**
 * What can be chosen next, with the videos each option would leave: categories to add to those
 * chosen, and the idols and years to change to.
 */
async function getFilterOptions(filters) {
    const added = whereFilters(filters);
    const otherIdol = whereFilters({ ...filters, idol: '' });
    const otherYear = whereFilters({ ...filters, year: null });
    const [categories, idols, years] = await Promise.all([
        db.query(
            `SELECT c.id, c.name, COUNT(*) AS quantity FROM jav.jav j
            JOIN jav.jav_category jc ON jc.jav_id = j.id JOIN jav.category c ON c.id = jc.category_id
            ${added.where} GROUP BY c.id ORDER BY c.name`,
            added.params
        ),
        db.query(
            `SELECT i.id, i.name, COUNT(*) AS quantity FROM jav.jav j
            JOIN jav.jav_idol ji ON ji.jav_id = j.id JOIN jav.idol i ON i.id = ji.idol_id
            ${otherIdol.where} GROUP BY i.id ORDER BY i.name = ?, i.name`,
            [...otherIdol.params, config.unknownIdol]
        ),
        db.query(
            `SELECT YEAR(j.release_date) AS year, COUNT(*) AS quantity FROM jav.jav j
            ${otherYear.where} AND j.release_date IS NOT NULL GROUP BY year ORDER BY year DESC`,
            otherYear.params
        )
    ]);
    return { Categories: categories.filter(({ name }) => !filters.categories.includes(name)), Idols: idols, Years: years };
}

/** All the videos, or those that meet every filter: `category` (one or several), `idol` and `year`. */
async function getJavByPage(page = 1, order = 'release_date', order2 = 'desc', asked = {}) {
    const offset = helper.getOffset(page, config.listPerPageJavs);
    const filters = await readFilters(asked);
    const { where, params } = whereFilters(filters);

    const [rows, [{ total }], options] = await Promise.all([
        db.query(
            `SELECT * FROM jav.jav j ${where} order by ${helper.orderColumn(order, 'release_date')} ${helper.orderDirection(order2)}, j.id DESC LIMIT ?,?`,
            [...params, offset, config.listPerPageJavs]
        ),
        db.query(`SELECT COUNT(*) AS total FROM jav.jav j ${where}`, params),
        getFilterOptions(filters)
    ]);

    const pagesData = helper.getCountPages(page, config.listPerPageJavs, total);

    return {
        Response: {
            Javs: helper.emptyOrRows(rows),
            Filters: filters,
            ...options,
            total,
            page: page,
            nextPage: pagesData.nextPage,
            lastPage: pagesData.lastPage
        }
    }
}

async function getHistoryJav(history = [], page = 1) {
    const offset = helper.getOffset(page, config.listPerPageJavs);

    const ids = (Array.isArray(history) ? history : [])
        .map(id => parseInt(id, 10))
        .filter(Number.isFinite);

    let rows = [];
    let total = 0;

    if (ids.length > 0) {
        // Keep the order of the history list (FIELD returns the position of j.id in it).
        rows = await db.query(
            `SELECT * FROM jav.jav j WHERE j.hide = 0 and j.id in (?) ORDER BY FIELD(j.id, ?) LIMIT ?,?`,
            [ids, ids, offset, config.listPerPageJavs]
        );

        [{ total }] = await db.query(
            `SELECT COUNT(*) AS total FROM jav.jav j WHERE j.hide = 0 and j.id in (?)`,
            [ids]
        );
    }

    const pagesData = helper.getCountPages(page, config.listPerPageJavs, total);

    return {
        Response: {
            Javs: helper.emptyOrRows(rows),
            page: page,
            nextPage: pagesData.nextPage,
            lastPage: pagesData.lastPage
        }
    }
}

/** Counts a view of a published video. The website asks for it once a person opens its page. */
async function addView(id) {
    await db.query(
        `INSERT INTO jav.jav_view (jav_id) SELECT id FROM jav.jav WHERE id = ? AND hide = 0`,
        [helper.toInt(id, 0)]
    );
    return { Response: true };
}

/** The most watched videos of the last 7 days. */
async function getJavByViews(page = 1) {
    const offset = helper.getOffset(page, config.listPerPageJavs);

    const rows = await db.query(
        `SELECT j.*, count(jv.jav_id) as views FROM jav.jav j join jav_view jv on j.id = jv.jav_id WHERE j.hide = 0 and jv.creation >= NOW() - INTERVAL 7 DAY group by jv.jav_id order by views desc, j.id desc LIMIT ?,?`,
        [offset, config.listPerPageJavs]
    );

    const [{ total }] = await db.query(
        `SELECT COUNT(DISTINCT jv.jav_id) AS total FROM jav.jav j join jav_view jv on j.id = jv.jav_id WHERE j.hide = 0 and jv.creation >= NOW() - INTERVAL 7 DAY`
    );

    const pagesData = helper.getCountPages(page, config.listPerPageJavs, total);

    return {
        Response: {
            Javs: helper.emptyOrRows(rows),
            page: page,
            nextPage: pagesData.nextPage,
            lastPage: pagesData.lastPage
        }
    }
}

async function getAllJavByPage(page = 1) {
    const offset = helper.getOffset(page, config.listPerPageJavs);

    const rows = await db.query(
        `SELECT * FROM jav.jav j order by release_date desc LIMIT ?,?`,
        [offset, config.listPerPageJavs]
    );

    const [{ total }] = await db.query(
        `SELECT COUNT(*) AS total FROM jav.jav j`
    );

    const pagesData = helper.getCountPages(page, config.listPerPageJavs, total);

    return {
        Response: {
            Javs: helper.emptyOrRows(rows),
            page: page,
            nextPage: pagesData.nextPage,
            lastPage: pagesData.lastPage
        }
    }
}

async function getJavById(id = 0) {

    const rowsJav = await db.query(
        `SELECT id, code, title, DATE_FORMAT(release_date,'%Y-%m-%d') as release_date, video, poster, hide FROM jav.jav j where j.id = ?`,
        [id]
    );

    if (rowsJav[0]) {
        const javId = rowsJav[0].id;
        const rowsCategories = await db.query(
            `SELECT * from category c join jav_category jc on c.id = jc.category_id where jc.jav_id = ?`,
            [javId]
        );
        rowsJav[0].categories = helper.emptyOrRows(rowsCategories);
        const rowsIdols = await db.query(
            `SELECT * from idol i join jav_idol ji on ji.idol_id = i.id WHERE ji.jav_id = ?`,
            [javId]
        );
        rowsJav[0].idols = helper.emptyOrRows(rowsIdols);
    }

    return {
        Response: helper.emptyOrRows(rowsJav[0])
    }
}


module.exports = {
    getJavByLatest,
    getJavByCode,
    getJavByRand,
    getRelatedJavs,
    getRecommendedJavs,
    addView,
    getSitemap,
    getJavByPage,
    getJavByViews,
    getAllJavByPage,
    getJavById,
    getHistoryJav,
}
