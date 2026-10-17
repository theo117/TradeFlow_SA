import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { Pool } from "pg";
import postgres from "postgres";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../lib/db/schema";
import { currency, formatDate } from "../lib/utils";

const state = vi.hoisted(() => ({ db: undefined as unknown as PostgresJsDatabase<typeof schema>, businessId: "" }));
vi.mock("@/lib/db", () => ({ get db() { return state.db; } }));
vi.mock("@/lib/auth", () => ({ requirePaidBusiness: async () => ({ id: state.businessId }) }));
vi.mock("@/lib/whatsapp", () => ({ parseWhatsappDeliveryState: () => null }));
import { getDashboardMetrics, getInvoiceById, getInvoices, getPublicQuoteById, getQuoteById, getQuotes } from "../lib/queries";

const adminUrl = process.env.PERFORMANCE_TEST_ADMIN_URL;
const execute = promisify(execFile);
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

it("preserves formatter output including decimal strings beyond Number precision", () => {
  const originalCurrency = new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" });
  for (const value of [0, -1.23, 123.45, "900719925474099.91", "-900719925474099.91"]) {
    expect(currency(value)).toBe(originalCurrency.format(value as number));
  }
  const originalDate = new Intl.DateTimeFormat("en-ZA", { day: "2-digit", month: "short", year: "numeric" });
  for (const value of ["2024-02-29", "2026-12-31T23:59:59Z"]) {
    expect(formatDate(value)).toBe(originalDate.format(new Date(value)));
  }
});

describe.skipIf(!adminUrl)("query budgets and output (disposable PostgreSQL 17)", () => {
  let admin: Pool;
  let pool: Pool;
  let client: ReturnType<typeof postgres>;
  let name: string;
  const statements: string[] = [];

  beforeAll(async () => {
    const url = new URL(adminUrl!);
    if (url.hostname !== "127.0.0.1" || url.pathname !== "/performance_test_admin") {
      throw new Error("Use only disposable localhost PostgreSQL with database performance_test_admin.");
    }
    admin = new Pool({ connectionString: url.href });
    const version = Number((await admin.query("SHOW server_version_num")).rows[0].server_version_num);
    expect(version).toBeGreaterThanOrEqual(170000);
    expect(version).toBeLessThan(180000);
    name = `perf_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE DATABASE "${name}"`);
    url.pathname = `/${name}`;
    await execute("npm", ["run", "db:migrate"], {
      env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: url.href }, timeout: 30000
    });
    pool = new Pool({ connectionString: url.href });
    await pool.query("INSERT INTO users(id,email,password_hash) VALUES ($1,'one@example.test','synthetic'),($2,'two@example.test','synthetic')", [id(1),id(2)]);
    await pool.query("INSERT INTO businesses(id,owner_id,name) VALUES ($1,$2,'One'),($3,$4,'Two')", [id(3),id(1),id(4),id(2)]);
    await pool.query("INSERT INTO customers(id,business_id,name) VALUES ($1,$2,'One customer'),($3,$4,'Two customer')", [id(5),id(3),id(6),id(4)]);
    await pool.query("INSERT INTO quotes(id,business_id,customer_id,status,total,internal_notes) VALUES ($1,$2,$3,'sent',123.45,'Private note')", [id(7),id(3),id(5)]);
    // Include all statuses, large paid history, and a foreign tenant. Amounts are
    // deliberately not recomputed by the optimization.
    await pool.query(`INSERT INTO invoices(business_id,customer_id,status,total,due_date)
      SELECT $1,$2,'paid',0.01,current_date FROM generate_series(1,1000)`, [id(3),id(5)]);
    for (const [n,status,total] of [[10,"draft","10.11"],[11,"sent","20.22"],[12,"overdue","30.33"],[13,"void","999.99"]] as const) {
      await pool.query("INSERT INTO invoices(id,business_id,customer_id,status,total,due_date) VALUES ($1,$2,$3,$4,$5,current_date - 1)", [id(n),id(3),id(5),status,total]);
    }
    await pool.query("INSERT INTO invoices(business_id,customer_id,status,total,due_date) VALUES ($1,$2,'overdue',99999,current_date - 1)", [id(4),id(6)]);
    client = postgres(url.href, { prepare: false, max: 4 });
    state.db = drizzle(client, { schema, logger: { logQuery: (query) => { statements.push(query); } } });
    state.businessId = id(3);
  }, 30000);

  afterAll(async () => {
    if (client) await client.end();
    if (pool) await pool.end();
    if (name) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    if (admin) await admin.end();
  });

  it("keeps scoped counts, overdue refresh, revenue and public/private shape within query budgets", async () => {
    const measurements: { label: string; queries: number; medianMs: number }[] = [];
    const operations = [
      ["dashboard", 8, async () => {
        const metrics = await getDashboardMetrics();
        expect(metrics.unpaidInvoiceCount).toBe(3);
        expect(metrics.overdueInvoiceCount).toBe(2);
        expect(metrics.outstandingInvoiceValue).toBe(60.66);
        expect(metrics.totalRevenue).toBe(Array.from({ length: 1000 }, () => 0.01).reduce((sum, amount) => sum + amount, 0));
      }],
      ["private quote", 3, async () => { expect((await getQuoteById(id(7)))?.internal_notes).toBe("Private note"); }],
      ["public quote", 3, async () => { expect(await getPublicQuoteById(id(7))).not.toHaveProperty("internal_notes"); }],
      ["private invoice", 4, async () => { expect((await getInvoiceById(id(11)))?.status).toBe("overdue"); }]
    ] as const;
    for (const [label,budget,run] of operations) {
      await run(); // warm connections and PostgreSQL buffers
      const timings: number[] = [];
      for (let n = 0; n < 7; n++) {
        statements.length = 0;
        const start = performance.now();
        await run();
        timings.push(performance.now() - start);
        expect(statements.length, label).toBe(budget);
      }
      measurements.push({ label, queries: budget, medianMs: timings.sort((a,b) => a-b)[3] });
    }
    const output = process.env.PERFORMANCE_METRICS_FILE;
    if (output) {
      if (!output.startsWith("/tmp/")) throw new Error("Use a disposable /tmp metrics file");
      await writeFile(output, JSON.stringify(measurements, null, 2));
    }
    for (const rows of [await getQuotes(), await getInvoices()]) {
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.business_id).toBe(id(3));
        expect(row.customer).toMatchObject({ name: "One customer" });
        expect(row.customer).not.toHaveProperty("address");
        expect(row.customer).not.toHaveProperty("whatsapp_phone");
        expect(row.customer).not.toHaveProperty("whatsapp_opt_in");
      }
    }
    state.businessId = id(4);
    expect(await getQuoteById(id(7))).toBeNull();
    expect(await getInvoiceById(id(11))).toBeNull();
    state.businessId = id(3);
  });
});
