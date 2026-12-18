# SQLite Voting System

A small voting web app built with Node.js and SQLite. It includes a sample poll, lets visitors cast a vote, and displays live totals. Votes persist in `data/voting.sqlite`.

## Requirements

- Node.js 22.5 or newer (uses the built-in `node:sqlite` module)

## Run

```powershell
npm start
```

Open [http://localhost:3000](http://localhost:3000). Set the `PORT` environment variable to use another port.

Run the test suite with:

```powershell
npm test
```

## How voting works

SQLite stores polls, options, and votes. A database uniqueness constraint allows only one vote per poll for each browser voter ID. The ID is held in an HTTP-only browser cookie, and only its SHA-256 hash is stored with the vote. The starter poll is created automatically the first time the database is opened.

This is a local demo, not an election platform: browser cookies do not verify a voter's real-world identity and can be cleared or changed. Do not use it for high-stakes or legally binding elections.
