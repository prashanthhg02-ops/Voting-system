const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("../server");

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "voting-system-"));
const server = createServer({ databasePath: path.join(temporaryDirectory, "test.sqlite") });
let baseUrl;

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

test("serves the voting page and a seeded poll", async () => {
  const page = await fetch(baseUrl);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Community vote/);

  const response = await fetch(`${baseUrl}/api/polls`);
  const polls = await response.json();
  assert.equal(response.status, 200);
  assert.equal(polls.length, 1);
  assert.equal(polls[0].options.length, 3);
  assert.equal(polls[0].totalVotes, 0);
});

test("records a vote once and rejects a repeat from the same browser", async () => {
  const polls = await (await fetch(`${baseUrl}/api/polls`)).json();
  const poll = polls[0];
  const voteUrl = `${baseUrl}/api/polls/${poll.id}/votes`;
  const firstVote = await fetch(voteUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ optionId: poll.options[0].id })
  });
  assert.equal(firstVote.status, 201);

  const cookie = firstVote.headers.get("set-cookie").split(";")[0];
  const repeatVote = await fetch(voteUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ optionId: poll.options[1].id })
  });
  assert.equal(repeatVote.status, 409);

  const updatedPoll = (await (await fetch(`${baseUrl}/api/polls`, {
    headers: { Cookie: cookie }
  })).json())[0];
  assert.equal(updatedPoll.hasVoted, true);
  assert.equal(updatedPoll.totalVotes, 1);
  assert.equal(updatedPoll.options[0].votes, 1);
});

test("rejects an option that does not belong to the poll", async () => {
  const poll = (await (await fetch(`${baseUrl}/api/polls`)).json())[0];
  const response = await fetch(`${baseUrl}/api/polls/${poll.id}/votes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ optionId: "not-an-option" })
  });
  assert.equal(response.status, 400);
});
