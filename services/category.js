const db = require('./db');
const helper = require('../helper');
const config = require('../config');
const { getCurrentName } = require('./admin-names');

// Weight of each category when comparing videos or idols: the fewer videos it has, the more
// it says about them ("Solowork" is in most of the catalogue, so it counts little).
const CATEGORY_WEIGHTS = `(
    SELECT jc.category_id, LN(1 + (SELECT COUNT(*) FROM jav.jav WHERE hide = 0) / COUNT(*)) AS weight
    FROM jav.jav_category jc JOIN jav.jav j ON j.id = jc.jav_id AND j.hide = 0
    GROUP BY jc.category_id
)`;

// What `sort` accepts in getJavsByCategories.
const SORTS = {
    release: 'j.release_date DESC, j.id DESC',
    popular: '(SELECT COUNT(*) FROM jav.jav_view jv WHERE jv.jav_id = j.id) DESC, j.release_date DESC, j.id DESC'
};

async function getHotCategories(limit = 6) {
    const rows = await db.query(
        `select c.id, c.name, count(jc.category_id) as countJav from jav.jav_category jc join jav.category c on jc.category_id = c.id
        join jav.jav j on j.id = jc.jav_id and j.hide = 0
        group by jc.category_id order by countJav desc limit 0,?`,
        [helper.toInt(limit, 6, 1, 100)]
    );

    return {
        Response: helper.emptyOrRows(rows)
    }
}

/** Categories with published videos, and how many they have. */
async function getCategories() {
    const rows = await db.query(
        `SELECT c.id, c.name, COUNT(*) AS countJav FROM jav.category c
        JOIN jav.jav_category jc ON jc.category_id = c.id JOIN jav.jav j ON j.id = jc.jav_id AND j.hide = 0
        GROUP BY c.id ORDER BY c.name`
    );

    return {
        Response: helper.emptyOrRows(rows)
    }
}

/**
 * Videos of a category, by its name or a former one, optionally only those of one idol, with the
 * idols to filter by. `Category` is its current name, null if there is none.
 */
async function getJavsByCategories(page = 1, name = '', sort = 'release', idol = '') {
    const category = await getCurrentName('categories', String(name));
    name = category ?? name;
    const offset = helper.getOffset(page, config.listPerPageScenes);
    const orderBy = Object.hasOwn(SORTS, sort) ? SORTS[sort] : SORTS.release;

    let from = `FROM jav.jav j JOIN jav.jav_category jc ON jc.jav_id = j.id JOIN jav.category c ON c.id = jc.category_id
        WHERE j.hide = 0 AND c.name = ?`;
    const params = [String(name)];
    if (idol) {
        from += ` AND j.id IN (SELECT ji.jav_id FROM jav.jav_idol ji JOIN jav.idol i ON i.id = ji.idol_id WHERE i.name = ?)`;
        params.push(String(idol));
    }

    const rows = await db.query(
        `SELECT j.* ${from} ORDER BY ${orderBy} LIMIT ?,?`,
        [...params, offset, config.listPerPageScenes]
    );

    const [{ total }] = await db.query(`SELECT COUNT(*) AS total ${from}`, params);

    const idols = await db.query(
        `SELECT i.id, i.name, COUNT(*) AS quantity FROM jav.idol i
        JOIN jav.jav_idol ji ON ji.idol_id = i.id JOIN jav.jav j ON j.id = ji.jav_id AND j.hide = 0
        JOIN jav.jav_category jc ON jc.jav_id = j.id JOIN jav.category c ON c.id = jc.category_id
        WHERE c.name = ? GROUP BY i.id ORDER BY i.name = ?, i.name`,
        [String(name), config.unknownIdol]
    );

    const pagesData = helper.getCountPages(page, config.listPerPageJavs, total);

    return {
        Response:{
            Category: category,
            Javs: helper.emptyOrRows(rows),
            Idols: helper.emptyOrRows(idols),
            total,
            page: page,
            nextPage: pagesData.nextPage,
            lastPage: pagesData.lastPage
        }
    }
}

module.exports = {
    CATEGORY_WEIGHTS,
    getHotCategories,
    getCategories,
    getJavsByCategories,
}
