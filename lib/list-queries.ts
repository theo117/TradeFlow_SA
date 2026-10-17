import { and, asc, count, desc, eq, ilike, sql, type SQL } from "drizzle-orm";
import { requirePaidBusiness } from "@/lib/auth";
import { db } from "@/lib/db";
import { customers, quotes, invoices, recurringInvoiceTemplates as templates } from "@/lib/db/schema";
import { syncOverdueInvoices } from "@/lib/invoices";
import { normalizeListQuery, type ListInput, type ListQuery } from "@/lib/list-state";
import type { Customer } from "@/lib/types";

// Fixed ICU collation matches the application's English localeCompare ordering,
// including accents/case. Deployment PostgreSQL must provide en-x-icu.
const textOrder = (expression: SQL) => sql`${expression} collate "en-x-icu"`;
const direction = (expression: SQL, query: ListQuery) => query.direction === "asc" ? asc(expression) : desc(expression);
const joinedContact = sql`coalesce(${customers.name}, '') || ' ' || coalesce(${customers.email}, '') || ' ' || coalesce(${customers.phone}, '')`;
function searchWhere(expression: SQL, search: string) {
  if (!search) return undefined;
  // JS includes() treats %, _ and backslash literally. Do not expose LIKE wildcards.
  const literal = search.toLowerCase().replace(/[\\%_]/g, "\\$&");
  return ilike(expression, `%${literal}%`);
}
async function page<T>(query: ListQuery, rows: (offset: number) => Promise<T[]>, filteredCount: () => Promise<number>) {
  const [total, initial] = await Promise.all([filteredCount(), rows((query.page - 1) * query.pageSize)]);
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  const current = Math.min(query.page, totalPages);
  const items = current === query.page ? initial : await rows((current - 1) * query.pageSize);
  return { ...query, page: current, items, total, totalPages };
}
const customerRow = (row: typeof customers.$inferSelect): Customer => ({
  id: row.id, business_id: row.businessId, name: row.name, email: row.email, phone: row.phone,
  whatsapp_phone: row.whatsappPhone, whatsapp_opt_in: row.whatsappOptIn, address: row.address, created_at: row.createdAt
});
const contact = { id: customers.id, name: customers.name, email: customers.email, phone: customers.phone };
const mappedContact = (row: { id: string | null; name: string | null; email: string | null; phone: string | null } | null) =>
  row?.id ? { id: row.id, name: row.name ?? "Unknown", email: row.email, phone: row.phone } : null;

// Full dropdowns intentionally remain complete, but no contact/financial data is sent.
export async function getCustomerOptions() {
  const business = await requirePaidBusiness();
  return db.select({ id: customers.id, name: customers.name }).from(customers)
    .where(eq(customers.businessId, business.id)).orderBy(desc(customers.createdAt), asc(customers.id));
}

export async function getCustomerList(input: ListInput = {}) {
  const business = await requirePaidBusiness();
  const query = normalizeListQuery("customers", input);
  const scope = eq(customers.businessId, business.id);
  const where = and(scope, searchWhere(sql`${joinedContact} || ' ' || coalesce(${customers.whatsappPhone}, '') || ' ' || coalesce(${customers.address}, '')`, query.search));
  const sort = query.sort === "name" ? textOrder(sql`lower(${customers.name})`)
    : query.sort === "email" ? textOrder(sql`lower(coalesce(${customers.email}, ''))`) : sql`${customers.createdAt}`;
  const [result, [summary]] = await Promise.all([
    page(query, async (offset) => (await db.select().from(customers).where(where)
      .orderBy(direction(sort, query), desc(customers.createdAt), asc(customers.id)).limit(query.pageSize).offset(offset)).map(customerRow),
    async () => (await db.select({ total: count() }).from(customers).where(where))[0].total),
    db.select({ total: count(), withEmail: sql<number>`count(*) filter (where ${customers.email} is not null and ${customers.email} <> '')`.mapWith(Number),
      whatsappReady: sql<number>`count(*) filter (where ${customers.whatsappPhone} is not null and ${customers.whatsappPhone} <> '' and ${customers.whatsappOptIn})`.mapWith(Number)
    }).from(customers).where(scope)
  ]);
  return { ...result, unfilteredTotal: summary.total, summary };
}

// Preserve the existing per-row Number arithmetic and iteration order exactly.
// Read only scalar header fields, in bounded batches; never materialize full lists.
const SUMMARY_BATCH = 1000;
async function foldRows<T>(rows: (offset: number) => Promise<T[]>, consume: (row: T) => void) {
  for (let offset = 0; ; offset += SUMMARY_BATCH) {
    const batch = await rows(offset);
    batch.forEach(consume);
    if (batch.length < SUMMARY_BATCH) break;
  }
}

export async function getQuoteList(input: ListInput = {}) {
  const business = await requirePaidBusiness();
  const query = normalizeListQuery("quotes", input);
  const scope = eq(quotes.businessId, business.id);
  const where = and(scope, query.status === "all" ? undefined : eq(quotes.status, query.status as "draft" | "sent" | "accepted"),
    searchWhere(sql`${joinedContact} || ' ' || ${quotes.id}::text || ' ' || trim_scale(${quotes.total})::text`, query.search));
  const join = and(eq(quotes.customerId, customers.id), eq(customers.businessId, business.id));
  const sort = query.sort === "total" ? sql`${quotes.total}` : query.sort === "customer" ? textOrder(sql`coalesce(${customers.name}, 'Unknown customer')`) : sql`${quotes.createdAt}`;
  const stats = async () => {
    const summary = { total: 0, sent: 0, accepted: 0, value: 0 };
    await foldRows(async (offset) => db.select({ status: quotes.status, total: quotes.total }).from(quotes).where(scope)
      .orderBy(desc(quotes.createdAt), asc(quotes.id)).limit(SUMMARY_BATCH).offset(offset), (row) => {
        summary.total++; if (row.status === "sent") summary.sent++; if (row.status === "accepted") summary.accepted++; summary.value += Number(row.total);
      });
    return summary;
  };
  const [result, summary] = await Promise.all([
    page(query, async (offset) => (await db.select({ id: quotes.id, business_id: quotes.businessId, customer_id: quotes.customerId, status: quotes.status,
      total: quotes.total, created_at: quotes.createdAt, customer: contact }).from(quotes).leftJoin(customers, join).where(where)
      .orderBy(direction(sort, query), desc(quotes.createdAt), asc(quotes.id)).limit(query.pageSize).offset(offset))
      .map((row) => ({ ...row, customer: mappedContact(row.customer) })),
    async () => (await db.select({ total: count() }).from(quotes).leftJoin(customers, join).where(where))[0].total), stats()
  ]);
  return { ...result, unfilteredTotal: summary.total, summary };
}

export async function getInvoiceList(input: ListInput = {}) {
  const business = await requirePaidBusiness();
  await syncOverdueInvoices(business.id);
  const query = normalizeListQuery("invoices", input);
  const scope = eq(invoices.businessId, business.id);
  const where = and(scope, query.status === "all" ? undefined : eq(invoices.status, query.status as "draft" | "sent" | "paid" | "overdue" | "void"),
    searchWhere(sql`${invoices.invoiceNumber} || ' ' || ${joinedContact} || ' ' || trim_scale(${invoices.total})::text`, query.search));
  const join = and(eq(invoices.customerId, customers.id), eq(customers.businessId, business.id));
  const sort = query.sort === "total" ? sql`${invoices.total}` : query.sort === "customer" ? textOrder(sql`coalesce(${customers.name}, 'Unknown customer')`)
    : query.sort === "invoice_number" ? textOrder(sql`${invoices.invoiceNumber}`) : sql`${invoices.dueDate}`;
  const stats = async () => {
    const summary = { total: 0, unpaid: 0, value: 0 };
    await foldRows(async (offset) => db.select({ status: invoices.status, total: invoices.total }).from(invoices).where(scope)
      .orderBy(desc(invoices.createdAt), asc(invoices.id)).limit(SUMMARY_BATCH).offset(offset), (row) => {
        summary.total++; if (row.status !== "paid" && row.status !== "void") { summary.unpaid++; summary.value += Number(row.total); }
      });
    return summary;
  };
  const [result, summary] = await Promise.all([
    page(query, async (offset) => (await db.select({ id: invoices.id, business_id: invoices.businessId, customer_id: invoices.customerId, quote_id: invoices.quoteId,
      invoice_number: invoices.invoiceNumber, status: invoices.status, total: invoices.total, due_date: invoices.dueDate, created_at: invoices.createdAt, customer: contact })
      .from(invoices).leftJoin(customers, join).where(where).orderBy(direction(sort, query), desc(invoices.createdAt), asc(invoices.id)).limit(query.pageSize).offset(offset))
      .map((row) => ({ ...row, customer: mappedContact(row.customer) })),
    async () => (await db.select({ total: count() }).from(invoices).leftJoin(customers, join).where(where))[0].total), stats()
  ]);
  return { ...result, unfilteredTotal: summary.total, summary };
}

export async function getRecurringList(input: ListInput = {}) {
  const business = await requirePaidBusiness();
  const query = normalizeListQuery("recurring", input);
  const scope = eq(templates.businessId, business.id);
  const stats = async () => {
    const summary = { total: 0, active: 0, value: 0 };
    await foldRows(async (offset) => db.select({ status: templates.status, total: templates.total, frequency: templates.frequency }).from(templates).where(scope)
      .orderBy(asc(templates.nextInvoiceDate), asc(templates.id)).limit(SUMMARY_BATCH).offset(offset), (row) => {
        summary.total++; if (row.status === "active") { summary.active++; summary.value += Number(row.total) / (row.frequency === "monthly" ? 1 : row.frequency === "quarterly" ? 3 : 12); }
      });
    return summary;
  };
  const [result, summary] = await Promise.all([
    page(query, async (offset) => (await db.select({ id: templates.id, business_id: templates.businessId, customer_id: templates.customerId, name: templates.name,
      description: templates.description, frequency: templates.frequency, status: templates.status, total: templates.total, next_invoice_date: templates.nextInvoiceDate,
      payment_terms_days: templates.paymentTermsDays, created_at: templates.createdAt, customer: contact }).from(templates)
      .leftJoin(customers, and(eq(templates.customerId, customers.id), eq(customers.businessId, business.id))).where(scope)
      .orderBy(direction(sql`${templates.nextInvoiceDate}`, query), asc(templates.id)).limit(query.pageSize).offset(offset))
      .map((row) => ({ ...row, customer: mappedContact(row.customer) })),
    async () => (await db.select({ total: count() }).from(templates).where(scope))[0].total), stats()
  ]);
  return { ...result, unfilteredTotal: summary.total, summary };
}
