const jwt = require('jsonwebtoken');
const config = require('./config');

/** Parses an integer, falling back to `fallback` and clamping to [min, max]. */
function toInt(value, fallback, min = -Infinity, max = Infinity) {
  let n = parseInt(value, 10);
  if (!Number.isFinite(n)) {
    n = fallback;
  }
  return Math.min(Math.max(n, min), max);
}

function getOffset(currentPage = 1, listPerPage) {
  return (toInt(currentPage, 1, 1) - 1) * listPerPage;
}

function getCountPages(currentPage = 1, listPerPage, totalRows) {
  var nextPage;
  var lastPage;
  if (currentPage * listPerPage < totalRows) {
    nextPage = Number(currentPage) + 1;
  } else {
    nextPage = Number(currentPage);
  };
  if (totalRows % listPerPage == 0) {
    lastPage = totalRows / listPerPage;
  } else {
    lastPage = (Math.trunc(totalRows / listPerPage)) + 1;
  }
  return ({ nextPage, lastPage });
}

function emptyOrRows(rows) {
  if (!rows) {
    return [];
  }
  return rows;
}

/**
 * Returns a safely quoted column name for ORDER BY. Only plain identifiers are
 * accepted; anything else falls back to `fallback`.
 */
function orderColumn(column, fallback) {
  const name = /^[A-Za-z0-9_]+$/.test(column || '') ? column : fallback;
  return '`' + name + '`';
}

/** Returns 'ASC' or 'DESC'. */
function orderDirection(direction, fallback = 'DESC') {
  const value = String(direction || '').toUpperCase();
  return value === 'ASC' || value === 'DESC' ? value : fallback;
}

/** Accepts either "Bearer <token>" or a bare token. */
function extractToken(authorization) {
  if (typeof authorization !== 'string') {
    return undefined;
  }
  const parts = authorization.trim().split(' ');
  return parts.length > 1 ? parts[1] : parts[0];
}

/** Verifies the JWT in an Authorization header value. Throws if invalid. */
function verifyToken(authorization) {
  return jwt.verify(extractToken(authorization), config.jwtSecret);
}

function signToken(user) {
  return jwt.sign({
    username: user.email,
    userId: user.id,
    userAdmin: user.admin
  }, config.jwtSecret, {
    expiresIn: '7d'
  });
}

function isLoggedIn(req, res, next) {
  try {
    req.userData = jwt.verify(req.headers.authorization.split(' ')[1], config.jwtSecret);
    next();
  } catch (err) {
    return res.status(401).send({
      msg: 'Your session is not valid!'
    });
  }
}

module.exports = {
  toInt,
  getOffset,
  emptyOrRows,
  getCountPages,
  orderColumn,
  orderDirection,
  extractToken,
  verifyToken,
  signToken,
  isLoggedIn
}
