// Runs the whole test suite, including the PostgreSQL integration suites that plain
// `npm test` skips. Needs a disposable PostgreSQL 17 server on 127.0.0.1:
//
//   docker run -d --rm --name tradeflow-test-pg -e POSTGRES_PASSWORD=postgres \
//     -p 127.0.0.1:55432:5432 postgres:17
//   TEST_PG_URL=postgresql://postgres:postgres@127.0.0.1:55432/postgres npm run test:db
//
// Extra arguments go to Vitest: npm run test:db -- tests/pagination.test.ts
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";

const serverUrl = process.env.TEST_PG_URL;
if (!serverUrl || new URL(serverUrl).hostname !== "127.0.0.1") {
  console.error("Set TEST_PG_URL to a disposable PostgreSQL 17 server on 127.0.0.1. See scripts/test-db.mjs.");
  process.exit(1);
}

// Each suite names its own variable and admin database, so read them from the suites:
// a new suite is picked up here without having to be registered anywhere.
const testsDir = fileURLToPath(new URL("../tests/", import.meta.url));
const env = { ...process.env };
const databases = [];
for (const file of readdirSync(testsDir).filter((name) => name.endsWith(".test.ts"))) {
  const source = readFileSync(`${testsDir}${file}`, "utf8");
  const variable = source.match(/process\.env\.(\w+_TEST_ADMIN_URL)/)?.[1];
  if (!variable) continue;
  const database = source.match(/"\/(\w+_test_admin)"/)?.[1];
  if (!database) {
    console.error(`${file} uses ${variable} but does not name its admin database.`);
    process.exit(1);
  }
  const url = new URL(serverUrl);
  url.pathname = `/${database}`;
  env[variable] = url.href;
  databases.push(database);
}

const client = new pg.Client({ connectionString: serverUrl });
await client.connect();
try {
  const existing = new Set((await client.query("select datname from pg_database")).rows.map((row) => row.datname));
  for (const database of databases) {
    if (!existing.has(database)) await client.query(`create database "${database}"`);
  }
} finally {
  await client.end();
}

// Suites use separate databases, so files can safely run side by side.
const vitest = fileURLToPath(new URL("../node_modules/vitest/vitest.mjs", import.meta.url));
const { status } = spawnSync(process.execPath, [vitest, "run", "--maxWorkers=3", ...process.argv.slice(2)], { env, stdio: "inherit" });
process.exit(status ?? 1);
