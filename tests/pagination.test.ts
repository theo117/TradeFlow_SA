import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { Pool } from "pg";
import postgres from "postgres";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../lib/db/schema";
import { listHref, listRange, normalizeListQuery } from "../lib/list-state";

const state = vi.hoisted(() => ({ db: undefined as unknown as PostgresJsDatabase<typeof schema>, businessId: "" }));
vi.mock("@/lib/db", () => ({ get db() { return state.db; } }));
vi.mock("@/lib/auth", () => ({ requirePaidBusiness: async () => ({ id: state.businessId }) }));
vi.mock("@/lib/whatsapp", () => ({ parseWhatsappDeliveryState: () => null }));
import { getCustomerList, getQuoteList, getInvoiceList, getRecurringList, getCustomerOptions } from "../lib/list-queries";
import { getCustomers, getQuotes, getInvoices, getRecurringInvoiceTemplates } from "../lib/queries";
import { GET as exportCustomers } from "../app/api/export/customers/route";
import { GET as exportInvoices } from "../app/api/export/invoices/route";

it("normalizes untrusted controls and resets page for search/filter/sort URL transitions", () => {
  expect(normalizeListQuery("invoices", { page: 0, pageSize: 500, sort: "total; drop table users", direction: "sideways", status: "invalid" }))
    .toMatchObject({ page: 1, pageSize: 100, sort: "due_date", direction: "asc", status: "all" });
  const current = normalizeListQuery("quotes", { page: 3, search: "a%b_", status: "sent", sort: "total", direction: "asc" });
  const next = new URL(listHref("/dashboard/quotes", current, { page: 2 }), "http://localhost");
  expect(next.searchParams.get("page")).toBe("2"); expect(next.searchParams.get("search")).toBe("a%b_");
  for (const patch of [{ search: "new" }, { status: "draft" }, { sort: "created_at" }, { direction: "desc" }]) {
    const changed = new URL(listHref("/dashboard/quotes", current, patch), "http://localhost");
    expect(changed.searchParams.get("page")).toBe("1");
    expect(normalizeListQuery("quotes", Object.fromEntries(changed.searchParams))).toMatchObject({ ...current, ...patch, page: 1 });
  }
  expect(listRange({ page: 1, pageSize: 6, total: 0 })).toBe("0-0 of 0");
});

const adminUrl = process.env.PAGINATION_TEST_ADMIN_URL;
const execute = promisify(execFile);
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

describe.skipIf(!adminUrl)("server lists (disposable PostgreSQL 17)", () => {
  let admin: Pool; let pool: Pool; let client: ReturnType<typeof postgres>; let name: string;
  const statements: string[] = [];
  beforeAll(async () => {
    const url = new URL(adminUrl!);
    if (url.hostname !== "127.0.0.1" || url.pathname !== "/pagination_test_admin") throw new Error("Use disposable localhost database pagination_test_admin only.");
    admin = new Pool({ connectionString: url.href });
    const version = Number((await admin.query("SHOW server_version_num")).rows[0].server_version_num);
    expect(version).toBeGreaterThanOrEqual(170000); expect(version).toBeLessThan(180000);
    expect((await admin.query("SELECT collname FROM pg_collation WHERE collname='en-x-icu'")).rows).toHaveLength(1);
    name = `pagination_${randomUUID().replaceAll("-", "")}`; await admin.query(`CREATE DATABASE "${name}"`); url.pathname = `/${name}`;
    await execute("npm", ["run", "db:migrate"], { env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: url.href }, timeout: 30000 });
    pool = new Pool({ connectionString: url.href });
    await pool.query("INSERT INTO users(id,email,password_hash) VALUES ($1,'one@example.test','synthetic'),($2,'two@example.test','synthetic')", [id(1),id(2)]);
    await pool.query("INSERT INTO businesses(id,owner_id,name) VALUES ($1,$2,'One'),($3,$4,'Two')", [id(3),id(1),id(4),id(2)]);
    const names = ["Zulu", "alpha", "Alpha", "éclair", "Éclair", "Beta", "100%_literal\\path", "Telephone", "WhatsApp", "Address", "lower", "UPPER", "Other", "Last", "Final"];
    for (let i = 0; i < names.length; i++) {
      await pool.query("INSERT INTO customers(id,business_id,name,email,phone,whatsapp_phone,whatsapp_opt_in,address,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'2026-01-01'::timestamptz + $9 * interval '1 day')", [id(100+i),id(3),names[i],i%2===0?`mail${i}@example.test`:null,`011-${i}`,`082-${i}`,i%3===0,`Street ${i}`,i]);
      await pool.query("INSERT INTO quotes(id,business_id,customer_id,status,total,internal_notes,created_at) VALUES ($1,$2,$3,$4,$5,'SECRET PRIVATE','2026-01-01'::timestamptz + $6 * interval '1 day')", [id(200+i),id(3),id(100+i),["draft","sent","accepted"][i%3],(i+1)*10.1,i]);
      await pool.query("INSERT INTO invoices(id,business_id,customer_id,invoice_number,status,total,due_date,created_at) VALUES ($1,$2,$3,$4,$5,$6,'2099-01-01'::date + $7::int,'2026-01-01'::timestamptz + $7 * interval '1 day')", [id(300+i),id(3),id(100+i),`INV-TEST-${String(i).padStart(3,"0")}`,["draft","sent","paid","overdue","void"][i%5],(i+1)*10.1,i]);
      await pool.query("INSERT INTO recurring_invoice_templates(id,business_id,customer_id,name,description,status,frequency,total,next_invoice_date) VALUES ($1,$2,$3,$4,'Repeat service',$5,$6,$7,'2099-01-01'::date + $8::int)", [id(400+i),id(3),id(100+i),`Template ${i}`,i%2===0?"active":"paused",["monthly","quarterly","annually"][i%3],(i+1)*10.1,i]);
    }
    await pool.query("INSERT INTO customers(id,business_id,name,email) VALUES ($1,$2,'FOREIGN','foreign@example.test')", [id(999),id(4)]);
    await pool.query("INSERT INTO quotes(business_id,customer_id,status,total) VALUES ($1,$2,'sent',999)", [id(4),id(999)]);
    await pool.query("INSERT INTO invoices(business_id,customer_id,status,total,due_date) VALUES ($1,$2,'sent',999,'2000-01-01')", [id(4),id(999)]);
    await pool.query("INSERT INTO recurring_invoice_templates(business_id,customer_id,name,description,frequency,total,next_invoice_date) VALUES ($1,$2,'FOREIGN','Foreign','monthly',999,'2000-01-01')", [id(4),id(999)]);
    client = postgres(url.href, { prepare: false, max: 4 });
    state.db = drizzle(client, { schema, logger: { logQuery: (query) => { statements.push(query); } } }); state.businessId = id(3);
  }, 30000);
  afterAll(async () => {
    if (client) await client.end(); if (pool) await pool.end();
    if (name) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`); if (admin) await admin.end();
  });

  const lists = [getCustomerList, getQuoteList, getInvoiceList, getRecurringList] as const;
  for (const [index,label] of ["customers","quotes","invoices","recurring"].entries()) {
    it(`${label}: bounds pages, scoped counts, empty results, invalid input and stable ties`, async () => {
      const list = lists[index];
      const first = await list(); const second = await list({ page: 2 });
      expect(first).toMatchObject({ page: 1, pageSize: 6, total: 15, totalPages: 3, unfilteredTotal: 15 });
      expect(first.items).toHaveLength(6); expect(second.items).toHaveLength(6);
      expect(first.items.every((row) => row.business_id === id(3))).toBe(true);
      expect(new Set([...first.items,...second.items].map((row) => row.id)).size).toBe(12);
      const expected = Array.from({length:6},(_,i)=>id((index+1)*100+(index<2?14-i:i)));
      expect(first.items.map((row) => row.id)).toEqual(expected);
      const low = await list({ page: -1, pageSize: -2 }); expect(low.page).toBe(1); expect(low.pageSize).toBe(6);
      const high = await list({ page: 999999, pageSize: 6 }); expect(high.page).toBe(3); expect(high.items).toHaveLength(3);
      const invalid = await list({ sort: "pg_sleep(99)", direction: "invalid", status: "INVALID" }); expect(invalid.items).toEqual(first.items);
      expect((await list({ pageSize: 100000 })).pageSize).toBe(100);
      state.businessId = id(1); // no records; counts must not come from other tenants
      const empty = await list({ page: 2 }); expect(empty).toMatchObject({ total: 0, totalPages: 1, page: 1, items: [] });
      state.businessId = id(3);
    });
  }

  it("matches prior case-insensitive joined-field substring search, numeric strings and literal wildcards", async () => {
    const oldCustomers = await getCustomers(); const oldQuotes = await getQuotes(); const oldInvoices = await getInvoices();
    for (const term of ["ALPHA", "ÉCLAIR", "mail0@", "011-7", "082-8", "Street 9", "%_", "\\path", "100%_literal", "does-not-exist", "  Alpha  ", "éclair  mail4"]) {
      const needle = term.trim().toLowerCase();
      const expected = oldCustomers.filter((r) => [r.name,r.email??"",r.phone??"",r.whatsapp_phone??"",r.address??""].join(" ").toLowerCase().includes(needle));
      expect((await getCustomerList({ search: term, pageSize: 100 })).items.map((r)=>r.id), term).toEqual(expected.map((r)=>r.id));
    }
    for (const term of ["ALPHA", "mail0@", "011-7", "10.1", "10.10", id(200), "%_", "does-not-exist"]) {
      const needle = term.toLowerCase();
      const q = oldQuotes.filter((r)=>[r.customer?.name??"",r.customer?.email??"",r.customer?.phone??"",r.id,String(r.total)].join(" ").toLowerCase().includes(needle));
      const v = oldInvoices.filter((r)=>[r.invoice_number,r.customer?.name??"",r.customer?.email??"",r.customer?.phone??"",String(r.total)].join(" ").toLowerCase().includes(needle)).sort((a,b)=>a.due_date.localeCompare(b.due_date));
      expect((await getQuoteList({search:term,pageSize:100})).items.map((r)=>r.id),term).toEqual(q.map((r)=>r.id));
      expect((await getInvoiceList({search:term,pageSize:100})).items.map((r)=>r.id),term).toEqual(v.map((r)=>r.id));
    }
    const recurring = await getRecurringList({search:"ignored",status:"paused"});
    expect(recurring).toMatchObject({search:"",status:"all",total:15}); // no existing recurring search/filter controls
  });

  it("matches every status filter and keeps invoice overdue refresh tenant-scoped", async () => {
    for (const status of ["draft","sent","accepted"]) {
      const result = await getQuoteList({status,pageSize:100}); expect(result.total).toBe(5); expect(result.items.every((r)=>r.status===status)).toBe(true);
    }
    await pool.query("UPDATE invoices SET due_date='2000-01-01' WHERE id=$1",[id(301)]);
    const overdue = await getInvoiceList({status:"overdue"}); expect(overdue.total).toBe(4); expect(overdue.items.every((r)=>r.status==="overdue")).toBe(true);
    expect((await pool.query("SELECT status FROM invoices WHERE business_id=$1",[id(4)])).rows).toEqual([{status:"sent"}]);
    for (const status of ["draft","sent","paid","overdue","void"]) {
      const result = await getInvoiceList({status,pageSize:100}); expect(result.total).toBe(status==="sent"?2:status==="overdue"?4:3); expect(result.items.every((r)=>r.status===status)).toBe(true);
    }
    await pool.query("UPDATE invoices SET status='sent',due_date='2099-01-02' WHERE id=$1",[id(301)]);
  });

  it("matches allowlisted numeric/date/locale sorts in both directions, with deterministic ties", async () => {
    const c = await getCustomers(), q = await getQuotes(), v = await getInvoices(), t = await getRecurringInvoiceTemplates();
    for (const dir of ["asc","desc"] as const) {
      const factor=dir==="asc"?1:-1;
      for (const sort of ["name","email","created_at"] as const) {
        const expected=[...c].sort((a,b)=>factor*(sort==="created_at"?new Date(a.created_at).getTime()-new Date(b.created_at).getTime():(a[sort]??"").toLowerCase().localeCompare((b[sort]??"").toLowerCase())));
        expect((await getCustomerList({sort,direction:dir,pageSize:100})).items.map((r)=>r.id)).toEqual(expected.map((r)=>r.id));
      }
      for (const sort of ["customer","total","created_at"] as const) {
        const expected=[...q].sort((a,b)=>factor*(sort==="customer"?(a.customer?.name??"Unknown customer").localeCompare(b.customer?.name??"Unknown customer"):sort==="total"?Number(a.total)-Number(b.total):new Date(a.created_at).getTime()-new Date(b.created_at).getTime()));
        expect((await getQuoteList({sort,direction:dir,pageSize:100})).items.map((r)=>r.id)).toEqual(expected.map((r)=>r.id));
      }
      for (const sort of ["customer","total","due_date","invoice_number"] as const) {
        const expected=[...v].sort((a,b)=>factor*(sort==="customer"?(a.customer?.name??"Unknown customer").localeCompare(b.customer?.name??"Unknown customer"):sort==="total"?Number(a.total)-Number(b.total):sort==="due_date"?a.due_date.localeCompare(b.due_date):a.invoice_number.localeCompare(b.invoice_number)));
        expect((await getInvoiceList({sort,direction:dir,pageSize:100})).items.map((r)=>r.id)).toEqual(expected.map((r)=>r.id));
      }
      expect((await getRecurringList({direction:dir,pageSize:100})).items.map((r)=>r.id)).toEqual([...t].sort((a,b)=>factor*a.next_invoice_date.localeCompare(b.next_invoice_date)).map((r)=>r.id));
    }
    // Tied created dates still page deterministically instead of repeating/skipping rows.
    await pool.query("UPDATE quotes SET created_at='2026-01-01' WHERE business_id=$1",[id(3)]);
    const first=await getQuoteList(), second=await getQuoteList({page:2});
    expect([...first.items,...second.items].map((r)=>r.id)).toEqual(Array.from({length:12},(_,i)=>id(200+i)));
    await pool.query("UPDATE quotes SET created_at='2026-01-01'::timestamptz + (right(id::text,3)::int-200)* interval '1 day' WHERE business_id=$1",[id(3)]);
  });

  it("keeps whole-tenant financial headers, private notes out of lists, complete minimal pickers and full exports", async () => {
    const [c,q,v,t]=await Promise.all([getCustomers(),getQuotes(),getInvoices(),getRecurringInvoiceTemplates()]);
    const [cp,qp,vp,tp]=await Promise.all([getCustomerList({search:"ALPHA"}),getQuoteList({status:"accepted"}),getInvoiceList({status:"void"}),getRecurringList({page:2})]);
    expect(cp.summary).toEqual({total:15,withEmail:c.filter((r)=>r.email).length,whatsappReady:c.filter((r)=>r.whatsapp_phone&&r.whatsapp_opt_in).length});
    expect(qp.summary).toEqual({total:15,sent:5,accepted:5,value:q.reduce((sum,r)=>sum+Number(r.total),0)});
    const unpaid=v.filter((r)=>r.status!=="paid"&&r.status!=="void");
    expect(vp.summary).toEqual({total:15,unpaid:unpaid.length,value:unpaid.reduce((sum,r)=>sum+Number(r.total),0)});
    expect(tp.summary).toEqual({total:15,active:t.filter((r)=>r.status==="active").length,value:t.filter((r)=>r.status==="active").reduce((sum,r)=>sum+Number(r.total)/(r.frequency==="monthly"?1:r.frequency==="quarterly"?3:12),0)});
    expect(JSON.stringify(qp)).not.toContain("SECRET PRIVATE");
    const options=await getCustomerOptions(); expect(options).toHaveLength(15); expect(Object.keys(options[0]).sort()).toEqual(["id","name"]);
    for (const response of [await exportCustomers(),await exportInvoices()]) {
      const csv=await response.text(); expect(csv.split("\n").filter(Boolean)).toHaveLength(16); expect(csv).not.toContain("FOREIGN");
    }
  });

  it("measures O(page size) item payloads on 5000/5000/5000/1000 tenant records", async () => {
    // IDs/timestamps are unique, so the original ordered financial reductions
    // and the bounded scalar reductions can also be compared exactly at scale.
    await pool.query(`INSERT INTO customers(business_id,name,email,created_at)
      SELECT $1,'Scale customer '||n,'scale'||n||'@example.test','2027-01-01'::timestamptz+n*interval '1 second' FROM generate_series(1,4985) n`,[id(3)]);
    await pool.query(`INSERT INTO quotes(business_id,customer_id,status,total,created_at)
      SELECT $1,$2,'sent',0.01,'2027-01-01'::timestamptz+n*interval '1 second' FROM generate_series(1,4985) n`,[id(3),id(100)]);
    await pool.query(`INSERT INTO invoices(business_id,customer_id,status,total,due_date,created_at)
      SELECT $1,$2,'sent',0.01,'2099-12-31','2027-01-01'::timestamptz+n*interval '1 second' FROM generate_series(1,4985) n`,[id(3),id(100)]);
    await pool.query(`INSERT INTO recurring_invoice_templates(business_id,customer_id,name,description,frequency,total,next_invoice_date)
      SELECT $1,$2,'Scale template '||n,'Service','monthly',0.01,'2099-01-01'::date+n FROM generate_series(1,985) n`,[id(3),id(100)]);
    const measurements=[];
    const old=[getCustomers,getQuotes,getInvoices,getRecurringInvoiceTemplates];
    for (let i=0;i<lists.length;i++) {
      statements.length=0;let started=performance.now(); const before=await old[i]();const oldMs=performance.now()-started;const oldCount=statements.length;
      statements.length=0;started=performance.now();const after=await lists[i]();const newMs=performance.now()-started;const newCount=statements.length;
      expect(before).toHaveLength(i===3?1000:5000);expect(after.items).toHaveLength(6);expect(after.total).toBe(before.length);
      if(i===1)expect(after.summary).toMatchObject({value:(before as Awaited<ReturnType<typeof getQuotes>>).reduce((sum,r)=>sum+Number(r.total),0)});
      if(i===2)expect(after.summary).toMatchObject({value:(before as Awaited<ReturnType<typeof getInvoices>>).filter((r)=>r.status!=="paid"&&r.status!=="void").reduce((sum,r)=>sum+Number(r.total),0)});
      measurements.push({list:["customers","quotes","invoices","recurring"][i],beforeRows:before.length,afterRows:after.items.length,oldCount,newCount,oldMs,newMs,beforeBytes:Buffer.byteLength(JSON.stringify(before)),afterBytes:Buffer.byteLength(JSON.stringify(after))});
      expect(statements.some((s)=>/limit/.test(s))).toBe(true);
    }
    // Record a disposable plan for the existing tenant index + bounded top-N sort.
    const plan=await pool.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT id FROM quotes WHERE business_id=$1 ORDER BY created_at DESC,id ASC LIMIT 6',[id(3)]);
    const output=process.env.PAGINATION_METRICS_FILE;
    if(output){if(!output.startsWith("/tmp/"))throw new Error("Use a /tmp metrics file");await writeFile(output,JSON.stringify({measurements,plan:plan.rows},null,2));}
  },30000);
});
