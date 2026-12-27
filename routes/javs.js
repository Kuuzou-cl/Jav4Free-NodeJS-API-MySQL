const express = require('express');
const router = express.Router();
const javs = require('../services/jav');

/* GET Javs Latest jav Homepage*/
router.get('/getlatest', async function(req, res, next) {
  try {
    res.json(await javs.getJavByLatest(req.query.limit,req.query.order));
  } catch (err) {
    console.error(`Error while getting newest Javs `, err.message);
    next(err);
  }
});

/* GET Javs by code*/
router.get('/getjavbycode', async function(req, res, next) {
  try {
    res.json(await javs.getJavByCode(req.query.code));
  } catch (err) {
    console.error(`Error while getting newest Javs `, err.message);
    next(err);
  }
});

/* GET Javs Random jav page*/
router.get('/getrandom', async function(req, res, next) {
  try {
    res.json(await javs.getJavByRand(req.query.limit));
  } catch (err) {
    console.error(`Error while getting newest Javs `, err.message);
    next(err);
  }
});

/* GET Javs to watch after another one */
router.get('/getrelated', async function(req, res, next) {
  try {
    res.json(await javs.getRelatedJavs(req.query.code, req.query.limit));
  } catch (err) {
    console.error(`Error while getting related Javs `, err.message);
    next(err);
  }
});

/* GET what the website's sitemap lists */
router.get('/getsitemap', async function(req, res, next) {
  try {
    res.json(await javs.getSitemap());
  } catch (err) {
    console.error(`Error while getting the sitemap `, err.message);
    next(err);
  }
});

/* GET Javs by order and page*/
router.get('/getjavbypage', async function(req, res, next) {
  try {
    res.json(await javs.getJavByPage(req.query.page, req.query.order, req.query.order2, req.query));
  } catch (err) {
    console.error(`Error while getting newest Javs `, err.message);
    next(err);
  }
});

router.get('/getjavbyviews', async function(req, res, next) {
  try {
    res.json(await javs.getJavByViews(req.query.page));
  } catch (err) {
    console.error(`Error while getting newest Javs `, err.message);
    next(err);
  }
});


/* GET all Javs by order and page*/
router.get('/getalljavbypage', async function(req, res, next) {
  try {
    res.json(await javs.getAllJavByPage(req.query.page));
  } catch (err) {
    console.error(`Error while getting newest Javs `, err.message);
    next(err);
  }
});

/* GET Javs by code*/
router.get('/getjavbyid', async function(req, res, next) {
  try {
    res.json(await javs.getJavById(req.query.id));
  } catch (err) {
    console.error(`Error while getting newest Javs `, err.message);
    next(err);
  }
});

/* Count a view of a Jav */
router.post('/addview', async function (req, res, next) {
  try {
    res.json(await javs.addView(req.body.id));
  } catch (err) {
    console.error(`Error while counting a view `, err.message);
    next(err);
  }
});

/* Get Jav History */
router.post('/historyJav', async function (req, res, next) {
  try {
    res.json(await javs.getHistoryJav(req.body.history, req.body.page));  
  } catch (error) {
    next(error)
  }
});

/* Javs for someone who watched these */
router.post('/getrecommended', async function (req, res, next) {
  try {
    res.json(await javs.getRecommendedJavs(req.body.history, req.body.limit));
  } catch (err) {
    console.error(`Error while getting recommended Javs `, err.message);
    next(err);
  }
});

module.exports = router;