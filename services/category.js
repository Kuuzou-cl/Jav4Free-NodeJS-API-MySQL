const db = require('./db');
const helper = require('../helper');
const config = require('../config');

async function getHotCategories(limit = 6) {
    const rows = await db.query(
        `select c.id, c.name, count(jc.category_id) as countJav from jav.jav_category jc join jav.category c on jc.category_id = c.id
        group by jc.category_id order by countJav desc limit 0,?`,
        [helper.toInt(limit, 6, 1, 100)]
    );

    return {
        Response: helper.emptyOrRows(rows)
    }
}

async function getCategories() {
    const rows = await db.query(
        `SELECT * FROM category order by name`
    );

    return {
        Response: helper.emptyOrRows(rows)
    }
}

async function getCategory(id = 0) {
    const rows = await db.query(
        `SELECT * FROM category WHERE id = ?`,
        [id]
    );

    const category = helper.emptyOrRows(rows[0]);
    return {
        Response: category,
        // The dashboard edit page reads `Category`.
        Category: category
    }
}

async function getJavsByCategories(page = 1, name = '') {
    const offset = helper.getOffset(page, config.listPerPageScenes);

    const rows = await db.query(
        `SELECT * from jav.jav j join jav_category jc on j.id = jc.jav_id where jc.category_id = (SELECT c.id from category c WHERE c.name = ?) order by j.release_date desc LIMIT ?,?`,
        [name, offset, config.listPerPageScenes]
    );

    const [{ total }] = await db.query(
        `SELECT COUNT(*) AS total from jav.jav j join jav_category jc on j.id = jc.jav_id where jc.category_id = (SELECT c.id from category c WHERE c.name = ?)`,
        [name]
    );
    const pagesData = helper.getCountPages(page, config.listPerPageJavs, total);

    return {
        Response:{
            Javs: helper.emptyOrRows(rows),
            page: page,
            nextPage: pagesData.nextPage,
            lastPage: pagesData.lastPage
        }
    }
}

module.exports = {
    getHotCategories,
    getCategories,
    getJavsByCategories,
    getCategory,
}
