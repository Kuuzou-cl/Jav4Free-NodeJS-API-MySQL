const express = require("express");
const cors = require('cors');

const config = require('./config');
const db = require('./services/db');
const javsRouter = require("./routes/javs");
const categoriesRouter = require("./routes/categories");
const idolsRouter = require("./routes/idols");
const usersRouter = require("./routes/users");
const searchesRouter = require("./routes/searches");
const cloudflareRouter = require("./routes/cloudflare");

const app = express();

app.disable('x-powered-by');
// Keep Express 4 query-string parsing (Express 5 defaults to "simple").
app.set('query parser', 'extended');

app.use(express.json());
app.use(
  express.urlencoded({
    extended: true,
  })
);
// Express 5 leaves req.body undefined when there is no body; Express 4 used {}.
app.use((req, res, next) => {
  if (req.body === undefined) {
    req.body = {};
  }
  next();
});

app.use(cors(config.cors));

app.get("/", (req, res) => {
  res.json({ message: "ok" });
});

app.use("/javs", javsRouter);

app.use("/categories", categoriesRouter);

app.use("/idols", idolsRouter);

app.use("/users", usersRouter);

app.use("/search", searchesRouter);

app.use("/cloudflare", cloudflareRouter);

/* Error handler middleware */
app.use((err, req, res, next) => {
  const statusCode = err.statusCode || err.status || 500;
  console.error(err.message, err.stack);
  res.status(statusCode).json({ message: err.message });
});

const server = app.listen(config.port, () => {
  console.log(`app listening at http://localhost:${config.port}`);
});

function shutdown(signal) {
  console.log(`${signal} received, closing server`);
  server.close(async () => {
    await db.close().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

module.exports = app;
