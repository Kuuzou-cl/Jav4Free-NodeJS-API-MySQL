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

async function newCategory(name = '') {
    if (typeof name === "string" && name.length === 0) {
        return {
            error: 'Name can\'t by empty.'
        }
    } else if (name === null) {
        return {
            error: 'Name can\'t by empty.'
        }
    } else {
        const rows = await db.query(
            `SELECT * FROM category where name = ?`,
            [name]
        );
        const data = { Categories: helper.emptyOrRows(rows) };

        if (data.Categories.length == 0) {
            await db.query(
                `INSERT INTO category (name) VALUES (?)`,
                [name]
            );
            return {
                msg: 'Category added.'
            }
        } else {
            return {
                error: 'Category already exist.'
            }
        }
    }
}

async function updateCategory(id = 0, name = '') {
    const rows = await db.query(
        `SELECT * FROM category where id = ?`,
        [id]
    );
    const data = { Categories: helper.emptyOrRows(rows) };

    const rows2 = await db.query(
        `SELECT * FROM category where name = ?`,
        [name]
    );
    const data2 = { Categories: helper.emptyOrRows(rows2) };

    if (data.Categories.length > 0 && data2.Categories.length == 0) {
        const result = await db.query(
            `UPDATE category set name = ? WHERE id = ?`,
            [name, id]
        );
        const newRows = await db.query(
            `SELECT * FROM category where id = ?`,
            [id]
        );
        return {
            Response: helper.emptyOrRows(newRows), meta: result
        }
    } else {
        return {
            error: 'Duplicated category name or Id does not exist!'
        }
    }
}

module.exports = {
    getHotCategories,
    getCategories,
    getJavsByCategories,
    newCategory,
    getCategory,
    updateCategory
}
