const db = require('./db');
const helper = require('../helper');
const config = require('../config');

async function attachCardRelations(rows) {
    for (let index = 0; index < rows.length; index++) {
        let rows_categories = await db.query(
            `select id, name from jav.category c join jav.jav_category jc on c.id = jc.category_id where jc.jav_id = ? ORDER BY RAND() limit 0,2`,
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

async function setJavRelations(tx, javId, categories = [], idols = []) {
    for (const category of categories || []) {
        await tx.query(
            `INSERT INTO jav_category (jav_id,category_id) VALUES (?, ?)`,
            [javId, category.id]
        );
    }
    for (const idol of idols || []) {
        await tx.query(
            `INSERT INTO jav_idol (jav_id,idol_id) VALUES (?, ?)`,
            [javId, idol.id]
        );
    }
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
        `SELECT * FROM jav j where j.code = ?`,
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
        await db.query(
            `INSERT INTO jav_view (jav_id) VALUES (?)`,
            [javId]
        );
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

async function getJavByPage(page = 1, order = 'release_date', order2 = 'desc') {
    const offset = helper.getOffset(page, config.listPerPageJavs);

    const rows = await db.query(
        `SELECT * FROM jav.jav j WHERE j.hide = 0 order by ${helper.orderColumn(order, 'release_date')} ${helper.orderDirection(order2)} LIMIT ?,?`,
        [offset, config.listPerPageJavs]
    );

    const [{ total }] = await db.query(
        `SELECT COUNT(*) AS total FROM jav.jav j WHERE j.hide = 0`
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

async function getJavByViews(page = 1) {
    const offset = helper.getOffset(page, config.listPerPageJavs);

    const rows = await db.query(
        `SELECT j.*, count(jv.jav_id) as views FROM jav.jav j join jav_view jv on j.id = jv.jav_id WHERE j.hide = 0 and YEARWEEK(jv.creation , 1) = YEARWEEK(CURDATE(), 1) group by jv.jav_id order by views desc LIMIT ?,?`,
        [offset, config.listPerPageJavs]
    );

    const [{ total }] = await db.query(
        `SELECT COUNT(DISTINCT jv.jav_id) AS total FROM jav.jav j join jav_view jv on j.id = jv.jav_id WHERE j.hide = 0 and YEARWEEK(jv.creation , 1) = YEARWEEK(CURDATE(), 1)`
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
        `SELECT id, code, title, DATE_FORMAT(release_date,'%Y-%m-%d') as release_date, video,static, preview, poster,vtt,hide FROM jav.jav j where j.id = ?`,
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

async function updateJav(id = 0, title = 'error', code = 'error', release_date = 'error', video = '', static = '', preview = '', poster = '', vtt = '', hide = 1, categories = [], idols = []) {

    const rows = await db.query(
        `SELECT * FROM jav.jav where id = ?`,
        [id]
    );
    const data = { Javs: helper.emptyOrRows(rows) };

    const rows2 = await db.query(
        `SELECT * FROM jav.jav where code = ?`,
        [code]
    );
    const data2 = { Javs: helper.emptyOrRows(rows2) };

    if (data.Javs.length > 0 && (data2.Javs.length == 0 || data.Javs[0].id == data2.Javs[0].id)) {
        return db.transaction(async tx => {
            const result = await tx.query(
                `UPDATE jav.jav set code = ?, title = ?, release_date = ?, video = ?, static = ?, preview = ?, poster = ?, vtt = ?, hide = ? WHERE id = ?`,
                [code, title, release_date, video, static, preview, poster, vtt, hide, id]
            );
            const newRows = await tx.query(
                `SELECT * FROM jav.jav where id = ?`,
                [id]
            );

            await tx.query(`DELETE FROM jav_category WHERE jav_id = ?`, [id]);
            await tx.query(`DELETE FROM jav_idol WHERE jav_id = ?`, [id]);
            await setJavRelations(tx, id, categories, idols);

            return {
                Jav: helper.emptyOrRows(newRows), meta: result
            }
        });
    } else {
        return {
            error: 'Duplicated Jav code!'
        }
    }
}

async function newJav(title = 'error', code = 'error', release_date = 'error', poster = '', hide = 1, categories = [], idols = []) {
    const rows = await db.query(
        `SELECT * FROM jav.jav where code = ?`,
        [code]
    );
    const data = { Javs: helper.emptyOrRows(rows) };

    if (data.Javs.length == 0) {
        return db.transaction(async tx => {
            const result = await tx.query(
                `INSERT INTO jav.jav (title,code,release_date,poster,hide) VALUES (?, ?, ?, ?, ?)`,
                [title, code, release_date, poster, hide]
            );
            const newRows = await tx.query(
                `SELECT * FROM jav.jav where id = ?`,
                [result.insertId]
            );

            await setJavRelations(tx, result.insertId, categories, idols);

            return {
                Jav: helper.emptyOrRows(newRows), meta: result
            }
        });
    } else {
        return {
            error: 'Duplicated Jav code!'
        }
    }
}

async function generateUploadUrl() {
    const { accountId, imagesToken } = config.cloudflare;
    if (!accountId || !imagesToken) {
        throw new Error('Cloudflare Images is not configured (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_IMAGES_TOKEN).');
    }

    const formdata = new FormData();
    formdata.append("requireSignedURLs", "True");
    formdata.append("metadata", "{\"key\":\"value\"}");

    const responseCloudflare = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/images/v2/direct_upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${imagesToken}` },
        body: formdata,
        redirect: "follow"
    });

    const urlData = await responseCloudflare.json();

    return {
        Response: urlData
    }
}

async function addFavorite(id = 1, token) {
    try {
        const decoded = helper.verifyToken(token);
        await db.query(
            `INSERT INTO jav.user_jav_favorite (user_id,jav_id) VALUES (?, ?)`,
            [decoded.userId, id]
        );
        return { Response: "Added to favorites JAVs" };
    } catch (error) {
        return { alive: false, Response: "Already added or Session Expired!" };
    }
}

async function deleteFavorite(id = 1, token) {
    try {
        const decoded = helper.verifyToken(token);
        await db.query(
            `DELETE FROM jav.user_jav_favorite WHERE user_id = ? and jav_id = ?`,
            [decoded.userId, id]
        );
        return { Response: "Delete from favorites JAVs" };
    } catch (error) {
        return { alive: false, Response: "Already deleted or Session Expired!" };
    }
}

async function checkFavorite(id = 1, token) {
    try {
        const decoded = helper.verifyToken(token);
        const rows = await db.query(
            `SELECT * FROM jav.user_jav_favorite WHERE user_id = ? and jav_id = ?`,
            [decoded.userId, id]
        );
        if (helper.emptyOrRows(rows).length == 0) {
            return { Response: false }
        } else {
            return { Response: true }
        }
    } catch (error) {
        return { alive: false, Response: "Session Expired!" };
    }
}

async function getFavoriteJavByPage(param = "release_date", order = "desc", page = 1, token) {
    const offset = helper.getOffset(page, config.listPerPageJavs);
    try {
        const decoded = helper.verifyToken(token);
        const rows = await db.query(
            `SELECT * FROM jav.jav jv join jav.user_jav_favorite jf on jv.id=jf.jav_id WHERE jf.user_id = ? order by jv.${helper.orderColumn(param, 'release_date')} ${helper.orderDirection(order)} LIMIT ?,?`,
            [decoded.userId, offset, config.listPerPageJavs]
        );
        const [{ total }] = await db.query(
            `SELECT COUNT(*) AS total FROM jav.jav jv join jav.user_jav_favorite jf on jv.id=jf.jav_id WHERE jf.user_id = ?`,
            [decoded.userId]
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

    } catch (error) {
        return { alive: false, Response: "Session Expired!" };
    }
}


module.exports = {
    getJavByLatest,
    getJavByCode,
    getJavByRand,
    getJavByPage,
    getJavByViews,
    getAllJavByPage,
    getJavById,
    getHistoryJav,
    updateJav,
    newJav,
    generateUploadUrl,
    addFavorite,
    deleteFavorite,
    checkFavorite,
    getFavoriteJavByPage
}
