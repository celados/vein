import { open } from "vein:sqlite";
import { listen } from "vein:http";
import { utc, formatIso } from "vein:time";
import { gzipSync } from "vein:zlib";

function parseCli(argv: string[]): { dbPath: string; port: number } {
  let dbPath = ":memory:";
  let port = 0;
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--db" && i + 1 < argv.length) {
      dbPath = argv[i + 1];
      i += 1;
    } else if (a === "--port" && i + 1 < argv.length) {
      port = Number(argv[i + 1]);
      i += 1;
    }
  }
  return { dbPath, port };
}

function extractQueryParam(query: string, key: string): string {
  if (query.length === 0) {
    return "";
  }
  const pairs = query.split("&");
  for (let i = 0; i < pairs.length; i++) {
    const eq = pairs[i].indexOf("=");
    if (eq >= 0) {
      const k = pairs[i].slice(0, eq);
      if (k === key) {
        return pairs[i].slice(eq + 1).replace(/%5E/giu, "^");
      }
    }
  }
  return "";
}

const cfg = parseCli(process.argv);
const db = open(cfg.dbPath);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, tag TEXT NOT NULL, score INTEGER NOT NULL, created_at TEXT NOT NULL);");

const tz = utc();
const seedTs = formatIso(tz, 1700000000000);
db.exec("BEGIN TRANSACTION;");
db.query("INSERT INTO items (name, tag, score, created_at) VALUES (?, ?, ?, ?)", ["alpha-seed", "core", 100, seedTs]);
db.query("INSERT INTO items (name, tag, score, created_at) VALUES (?, ?, ?, ?)", ["beta-seed", "aux", 50, seedTs]);
db.exec("COMMIT;");

const validNameRe = /^[A-Za-z0-9_-]{2,40}$/u;
const srv = listen(cfg.port, "127.0.0.1");
console.log(`READY ${srv.port}`);

let running = true;
let idleRounds = 0;
while (running) {
  const req = srv.accept(2000);
  if (req === null) {
    idleRounds += 1;
    if (idleRounds >= 30) {
      break;
    }
    continue;
  }
  idleRounds = 0;
  if (req.method === "POST" && req.path === "/items") {
    try {
      const data = JSON.parse(req.body);
      const name = String(data.name);
      const tag = String(data.tag);
      const score = Number(data.score);
      if (!validNameRe.test(name)) {
        srv.respond(req.reqId, 400, "application/json", JSON.stringify({ error: "invalid name" }));
      } else {
        const ts = formatIso(tz, 1700000001000);
        const inserted = db.query(
          "INSERT INTO items (name, tag, score, created_at) VALUES (?, ?, ?, ?) RETURNING id, name, tag, score, created_at",
          [name, tag, score, ts],
        );
        srv.respond(req.reqId, 201, "application/json", JSON.stringify({ item: inserted[0] }));
      }
    } catch (e) {
      srv.respond(req.reqId, 400, "application/json", JSON.stringify({ error: String(e) }));
    }
  } else if (req.method === "GET" && req.path === "/items") {
    const q = extractQueryParam(req.query, "q");
    const rows = db.query("SELECT id, name, tag, score, created_at FROM items ORDER BY id");
    if (q.length === 0) {
      srv.respond(req.reqId, 200, "application/json", JSON.stringify({ items: rows }));
    } else {
      try {
        const filterRe = new RegExp(q, "iu");
        const matched = rows.filter((r) => filterRe.test(String(r.name)) || filterRe.test(String(r.tag)));
        srv.respond(req.reqId, 200, "application/json", JSON.stringify({ query: q, items: matched }));
      } catch (_e) {
        srv.respond(req.reqId, 400, "application/json", JSON.stringify({ error: "bad regex" }));
      }
    }
  } else if (req.method === "GET" && req.path === "/report.gz") {
    const rows = db.query("SELECT id, name, tag, score, created_at FROM items ORDER BY id");
    const stats = db.query("SELECT COUNT(*) AS cnt, SUM(score) AS total_score FROM items");
    const payload = JSON.stringify({
      generatedAt: formatIso(tz, 1700000002000),
      count: stats[0].cnt,
      totalScore: stats[0].total_score,
      items: rows,
    });
    const gz = gzipSync(payload);
    srv.respond(req.reqId, 200, "application/gzip", gz);
  } else if (req.method === "POST" && req.path === "/shutdown") {
    srv.respond(req.reqId, 200, "application/json", JSON.stringify({ ok: true, bye: true }));
    running = false;
  } else {
    srv.respond(req.reqId, 404, "application/json", JSON.stringify({ error: "not found" }));
  }
}

srv.close();
db.close();
