const http = require('http');
const express = require("express");

const config = require('./config');
const db = require('./services/db');
const javsRouter = require("./routes/javs");
const categoriesRouter = require("./routes/categories");
const idolsRouter = require("./routes/idols");
const searchesRouter = require("./routes/searches");
const adminRouter = require("./routes/admin");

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

app.get("/", (req, res) => {
  res.json({ message: "ok" });
});

app.use("/javs", javsRouter);

app.use("/categories", categoriesRouter);

app.use("/idols", idolsRouter);

app.use("/search", searchesRouter);

app.use("/admin", adminRouter);

/* Error handler middleware */
app.use((err, req, res, next) => {
  const statusCode = err.statusCode || err.status || 500;
  console.error(err.message, err.stack);
  res.status(statusCode).json({ message: err.message });
});

// Loopback only: the API is internal, reached by the website's server on this machine.
const HOST = '127.0.0.1';
const server = http.createServer(app);

// During a pm2 reload the previous processes may still hold the port on another address
// (older versions listened on all of them): wait for them to exit instead of crashing.
let retriesLeft = 60;
server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE' || retriesLeft-- === 0) {
    throw err;
  }
  console.error(`port ${config.port} is in use, retrying`);
  setTimeout(() => server.listen(config.port, HOST), 500);
});
server.on('listening', () => {
  console.log(`app listening at http://${HOST}:${config.port}`);
});
server.listen(config.port, HOST);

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
