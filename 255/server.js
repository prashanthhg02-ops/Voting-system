const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const publicDirectory = path.join(__dirname, "public");
const defaultDatabasePath = path.join(__dirname, "data", "voting.sqlite");
const cookieName = "voter_id";
const cookieMaxAge = 60 * 60 * 24 * 365;

function createDatabase(databasePath) {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const database = new DatabaseSync(databasePath);
  database.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS polls (
      id TEXT PRIMARY KEY,
      question TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS options (
      id TEXT PRIMARY KEY,
      poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      UNIQUE (id, poll_id),
      UNIQUE (poll_id, label)
    );
    CREATE TABLE IF NOT EXISTS votes (
      poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
      option_id TEXT NOT NULL,
      voter_id_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (poll_id, voter_id_hash),
      FOREIGN KEY (option_id, poll_id) REFERENCES options(id, poll_id)
    );
  `);

  const pollCount = database.prepare("SELECT COUNT(*) AS count FROM polls").get().count;
  if (pollCount === 0) {
    const pollId = crypto.randomUUID();
    const insertPoll = database.prepare("INSERT INTO polls (id, question) VALUES (?, ?)");
    const insertOption = database.prepare("INSERT INTO options (id, poll_id, label) VALUES (?, ?, ?)");
    insertPoll.run(pollId, "What should we build next?");
    for (const label of ["A mobile app", "A new website", "More features"]) {
      insertOption.run(crypto.randomUUID(), pollId, label);
    }
  }

  return database;
}

function readCookie(request, name) {
  const cookies = request.headers.cookie || "";
  const cookie = cookies.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return cookie ? decodeURIComponent(cookie.slice(name.length + 1)) : null;
}

function getVoterHash(request) {
  const voterId = readCookie(request, cookieName);
  return voterId ? crypto.createHash("sha256").update(voterId).digest("hex") : null;
}

function sendJson(response, statusCode, data) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(data));
}

function getRequestBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 16_384) {
        reject(new Error("Request body is too large"));
        request.destroy();
      }
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("Request body must be valid JSON"));
      }
    });
    request.on("error", reject);
  });
}

function createServer({ databasePath = defaultDatabasePath } = {}) {
  const database = createDatabase(databasePath);

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");

    if (request.method === "GET" && url.pathname === "/api/polls") {
      const voterHash = getVoterHash(request);
      const polls = database.prepare(`
        SELECT p.id, p.question, p.status,
          (SELECT COUNT(*) FROM votes v WHERE v.poll_id = p.id) AS totalVotes,
          EXISTS (
            SELECT 1 FROM votes v
            WHERE v.poll_id = p.id AND v.voter_id_hash = ?
          ) AS hasVoted
        FROM polls p
        ORDER BY p.created_at DESC
      `).all(voterHash || "");

      const getOptions = database.prepare(`
        SELECT o.id, o.label, COUNT(v.option_id) AS votes
        FROM options o
        LEFT JOIN votes v ON v.option_id = o.id AND v.poll_id = o.poll_id
        WHERE o.poll_id = ?
        GROUP BY o.id, o.label
        ORDER BY o.rowid
      `);

      sendJson(response, 200, polls.map((poll) => ({
        ...poll,
        hasVoted: Boolean(poll.hasVoted),
        options: getOptions.all(poll.id)
      })));
      return;
    }

    const voteMatch = url.pathname.match(/^\/api\/polls\/([^/]+)\/votes$/);
    if (request.method === "POST" && voteMatch) {
      let body;
      try {
        body = await getRequestBody(request);
      } catch (error) {
        sendJson(response, 400, { error: error.message });
        return;
      }

      if (!body || typeof body.optionId !== "string") {
        sendJson(response, 400, { error: "Choose a valid option." });
        return;
      }

      const poll = database.prepare("SELECT status FROM polls WHERE id = ?").get(voteMatch[1]);
      if (!poll) {
        sendJson(response, 404, { error: "Poll not found." });
        return;
      }
      if (poll.status !== "open") {
        sendJson(response, 409, { error: "This poll is closed." });
        return;
      }

      const option = database.prepare(
        "SELECT id FROM options WHERE id = ? AND poll_id = ?"
      ).get(body.optionId, voteMatch[1]);
      if (!option) {
        sendJson(response, 400, { error: "Choose an option from this poll." });
        return;
      }

      let voterId = readCookie(request, cookieName);
      if (!voterId) {
        voterId = crypto.randomBytes(32).toString("hex");
        response.setHeader(
          "Set-Cookie",
          `${cookieName}=${encodeURIComponent(voterId)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${cookieMaxAge}`
        );
      }
      const voterHash = crypto.createHash("sha256").update(voterId).digest("hex");

      try {
        database.prepare(
          "INSERT INTO votes (poll_id, option_id, voter_id_hash) VALUES (?, ?, ?)"
        ).run(voteMatch[1], body.optionId, voterHash);
      } catch (error) {
        if (error.errcode === 1555 || error.errcode === 2067) {
          sendJson(response, 409, { error: "You have already voted in this poll." });
          return;
        }
        console.error("Failed to save vote:", error);
        sendJson(response, 500, { error: "Could not save your vote." });
        return;
      }

      sendJson(response, 201, { message: "Your vote has been recorded." });
      return;
    }

    if (request.method === "GET") {
      const requestedPath = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      const filePath = path.resolve(publicDirectory, requestedPath);
      if (!filePath.startsWith(publicDirectory + path.sep)) {
        sendJson(response, 404, { error: "Not found." });
        return;
      }

      fs.readFile(filePath, (error, content) => {
        if (error) {
          response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          response.end("Not found");
          return;
        }
        const contentType = filePath.endsWith(".css")
          ? "text/css; charset=utf-8"
          : filePath.endsWith(".js")
            ? "text/javascript; charset=utf-8"
            : "text/html; charset=utf-8";
        response.writeHead(200, {
          "Content-Type": contentType,
          "X-Content-Type-Options": "nosniff"
        });
        response.end(content);
      });
      return;
    }

    sendJson(response, 404, { error: "Not found." });
  });

  server.on("close", () => database.close());
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const server = createServer();
  server.listen(port, () => {
    console.log(`Voting system running at http://localhost:${port}`);
  });
}

module.exports = { createServer };
