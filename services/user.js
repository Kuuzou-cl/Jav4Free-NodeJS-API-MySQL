const db = require('./db');
const helper = require('../helper');
const config = require('../config');

async function login(email, password) {
    const rows = await db.query(
        `SELECT * FROM jav.user WHERE email = ? and pswd = AES_ENCRYPT(?, ?)`,
        [email, password, config.passwordAesKey]
    );
    const data = helper.emptyOrRows(rows);
    if (data[0]) {
        return {
            user: data[0].email,
            token: helper.signToken(data[0])
        }
    } else {
        return { error: 'error' };
    }
}

async function register(email, password) {
    const rows = await db.query(
        `SELECT * FROM jav.user WHERE email = ?`,
        [email]
    );
    const data = helper.emptyOrRows(rows);
    if (!data[0]) {
        await db.query(
            `INSERT INTO jav.user (email, pswd) VALUES(?, AES_ENCRYPT(?, ?))`,
            [email, password, config.passwordAesKey]
        );
        const rowsUser = await db.query(
            `SELECT * FROM jav.user WHERE email = ?`,
            [email]
        );
        const dataUser = helper.emptyOrRows(rowsUser);
        return {
            user: dataUser[0].email,
            token: helper.signToken(dataUser[0])
        }
    } else {
        return { error: 'Email already exist' };
    }
}

async function tokenAlive(email, token) {
    try {
        var decoded = helper.verifyToken(token);
        if (decoded.username == email) {
            return { alive: true, data: decoded };
        } else {
            return { alive: false, error: 'No match found! or your token has expired' };
        }
    } catch (error) {
        return { alive: false, error: error };
    }
}



module.exports = {
    login,
    register,
    tokenAlive
}
