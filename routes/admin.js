const express = require('express');
const router = express.Router();
const admins = require('../services/admin');

const bearer = req => /^Bearer (\S+)$/.exec(req.get('Authorization') ?? '')?.[1];

/* Log in: { user, password } */
router.post('/session', async function(req, res, next) {
  try {
    const { user, password } = req.body;
    if (typeof user !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ message: 'user and password are required' });
    }
    const session = await admins.logIn(user, password);
    if (!session) return res.status(401).json({ message: 'Wrong username or password' });
    res.json(session);
  } catch (err) {
    console.error(`Error while logging in `, err.message);
    next(err);
  }
});

/* From here on, only with the token of an open session */
router.use(async function(req, res, next) {
  try {
    const token = bearer(req);
    const admin = token ? await admins.getBySession(token) : null;
    if (!admin) return res.status(401).json({ message: 'Not logged in' });
    req.admin = admin;
    next();
  } catch (err) {
    console.error(`Error while checking the session `, err.message);
    next(err);
  }
});

router.get('/session', function(req, res) {
  res.json({ user: req.admin.username });
});

router.delete('/session', async function(req, res, next) {
  try {
    await admins.logOut(bearer(req));
    res.sendStatus(204);
  } catch (err) {
    console.error(`Error while logging out `, err.message);
    next(err);
  }
});

module.exports = router;
