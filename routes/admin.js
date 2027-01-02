const express = require('express');
const router = express.Router();
const admins = require('../services/admin');
const catalog = require('../services/admin-catalog');
const names = require('../services/admin-names');
const scripts = require('../services/admin-scripts');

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

router.get('/summary', async function(req, res, next) {
  try {
    res.json(await catalog.getSummary());
  } catch (err) {
    console.error(`Error while getting the summary `, err.message);
    next(err);
  }
});

/* The scripts that run by themselves */
router.get('/scripts', async function(req, res, next) {
  try {
    res.json(await scripts.getScripts());
  } catch (err) {
    console.error(`Error while getting the scripts `, err.message);
    next(err);
  }
});

/* One of them, with its code. Not `:id`, which has to be a number (see below) */
router.get('/scripts/:script', async function(req, res, next) {
  try {
    const script = await scripts.getScript(req.params.script);
    if (!script) return res.status(404).json({ message: 'Not found' });
    res.json(script);
  } catch (err) {
    console.error(`Error while getting a script `, err.message);
    next(err);
  }
});

/* Start one of them now */
router.post('/scripts/:script/run', async function(req, res, next) {
  try {
    const script = await scripts.runScript(req.params.script);
    if (!script) return res.status(404).json({ message: 'Not found' });
    if (script === 'running') return res.status(409).json({ message: 'It is already running' });
    console.log(`${req.admin.username} started ${script.Response.name}`);
    res.json(script);
  } catch (err) {
    console.error(`Error while starting a script `, err.message);
    next(err);
  }
});

/* Lists: ?page=&q=&sort=&filter= */
for (const [path, getList] of [['/javs', catalog.getJavs], ['/categories', catalog.getCategories], ['/idols', catalog.getIdols]]) {
  router.get(path, async function(req, res, next) {
    try {
      const { page, q, sort, filter } = req.query;
      res.json(await getList({ page, q, sort, filter }));
    } catch (err) {
      console.error(`Error while getting ${path} for the administrator `, err.message);
      next(err);
    }
  });
}

router.param('id', function(req, res, next, id) {
  if (!/^[1-9]\d{0,9}$/.test(id)) return res.status(404).json({ message: 'Not found' });
  next();
});

router.get('/javs/:id', async function(req, res, next) {
  try {
    const jav = await catalog.getJav(Number(req.params.id));
    if (!jav) return res.status(404).json({ message: 'Not found' });
    res.json(jav);
  } catch (err) {
    console.error(`Error while getting a Jav for the administrator `, err.message);
    next(err);
  }
});

/* { count }: publishes that many hidden videos */
router.post('/javs/publish', async function(req, res, next) {
  try {
    const codes = await catalog.publishJavs(req.body.count);
    console.log(`${req.admin.username} published ${codes.length} Javs: ${codes.join(', ')}`);
    res.json({ Response: { codes, summary: (await catalog.getSummary()).Response } });
  } catch (err) {
    console.error(`Error while publishing Javs `, err.message);
    next(err);
  }
});

/* Marks every video as reviewed */
router.post('/javs/review', async function(req, res, next) {
  try {
    const count = await catalog.reviewJavs();
    console.log(`${req.admin.username} marked ${count} Javs as reviewed`);
    res.json({ Response: { count, summary: (await catalog.getSummary()).Response } });
  } catch (err) {
    console.error(`Error while marking the Javs as reviewed `, err.message);
    next(err);
  }
});

/* Any of JAV_FIELDS; idols and categories are lists of ids */
const JAV_FIELDS = ['title', 'release_date', 'hide', 'reviewed', 'idols', 'categories'];

router.patch('/javs/:id', async function(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (!await catalog.updateJav(id, req.body)) return res.status(404).json({ message: 'Not found' });
    console.log(`${req.admin.username} changed the Jav ${id}: ${JAV_FIELDS.filter(name => req.body[name] !== undefined).join(', ')}`);
    res.json(await catalog.getJav(id));
  } catch (err) {
    console.error(`Error while changing a Jav `, err.message);
    next(err);
  }
});

/* Categories and idols: { name }, and { poster } in idols */
for (const kind of ['categories', 'idols']) {
  router.post(`/${kind}`, async function(req, res, next) {
    try {
      const item = await names.getItem(kind, await names.createItem(kind, req.body));
      console.log(`${req.admin.username} created ${item.Response.id} of the ${kind}: ${item.Response.name}`);
      res.status(201).json(item);
    } catch (err) {
      console.error(`Error while creating one of the ${kind} `, err.message);
      next(err);
    }
  });

  router.get(`/${kind}/:id`, async function(req, res, next) {
    try {
      const item = await names.getItem(kind, Number(req.params.id));
      if (!item) return res.status(404).json({ message: 'Not found' });
      res.json(item);
    } catch (err) {
      console.error(`Error while getting one of the ${kind} for the administrator `, err.message);
      next(err);
    }
  });

  /* { into: id }: the videos go to the other one, and this one disappears */
  router.post(`/${kind}/:id/merge`, async function(req, res, next) {
    try {
      const id = Number(req.params.id);
      const merged = await names.mergeItem(kind, id, req.body.into);
      if (!merged) return res.status(404).json({ message: 'Not found' });
      console.log(`${req.admin.username} merged ${id} of the ${kind} (${merged.from}) into ${req.body.into} (${merged.into})`);
      res.json(await names.getItem(kind, req.body.into));
    } catch (err) {
      console.error(`Error while merging two of the ${kind} `, err.message);
      next(err);
    }
  });

  router.patch(`/${kind}/:id`, async function(req, res, next) {
    try {
      const id = Number(req.params.id);
      if (!await names.updateItem(kind, id, req.body)) return res.status(404).json({ message: 'Not found' });
      const item = await names.getItem(kind, id);
      console.log(`${req.admin.username} changed ${id} of the ${kind}: ${item.Response.name}`);
      res.json(item);
    } catch (err) {
      console.error(`Error while changing one of the ${kind} `, err.message);
      next(err);
    }
  });
}

module.exports = router;
