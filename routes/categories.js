const express = require('express');
const router = express.Router();
const categories = require('../services/category');

/* Get Hot Categories HomePage*/
router.get('/getHotCategories', async function(req, res, next) {
  try {
    res.json(await categories.getHotCategories(req.query.limit));
  } catch (err) {
    console.error(`Error while getting Categories `, err.message);
    next(err);
  }
});

/* GET All Categories */
router.get('/getCategories', async function(req, res, next) {
  try {
    res.json(await categories.getCategories());
  } catch (err) {
    console.error(`Error while getting Categories `, err.message);
    next(err);
  }
});

/* GET javs by Category */
router.get('/getJavsByCategories', async function(req, res, next) {
  try {
    res.json(await categories.getJavsByCategories(req.query.page, req.query.name, req.query.sort, req.query.idol));
  } catch (err) {
    console.error(`Error while getting Javs `, err.message);
    next(err);
  }
});


module.exports = router;