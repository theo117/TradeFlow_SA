export type ListKind = "customers" | "quotes" | "invoices" | "recurring";
export type ListInput = Partial<Record<"page" | "pageSize" | "search" | "status" | "sort" | "direction", unknown>>;
export type ListQuery = { page: number; pageSize: number; search: string; status: string; sort: string; direction: "asc" | "desc" };
export type ListMeta = ListQuery & { total: number; totalPages: number; unfilteredTotal: number };
export type ListPage<T> = ListMeta & { items: T[] };

export const listConfig = {
  customers: { sort: "created_at", direction: "desc", sorts: ["created_at", "name", "email"], statuses: ["all"] },
  quotes: { sort: "created_at", direction: "desc", sorts: ["created_at", "total", "customer"], statuses: ["all", "draft", "sent", "accepted"] },
  invoices: { sort: "due_date", direction: "asc", sorts: ["due_date", "total", "customer", "invoice_number"], statuses: ["all", "draft", "sent", "paid", "overdue", "void"] },
  recurring: { sort: "next_invoice_date", direction: "asc", sorts: ["next_invoice_date"], statuses: ["all"] }
} as const;

export function normalizeListQuery(kind: ListKind, input: ListInput = {}): ListQuery {
  const config = listConfig[kind];
  const integer = (value: unknown, fallback: number, max: number) => {
    const number = typeof value === "string" || typeof value === "number" ? Number(value) : NaN;
    return Number.isSafeInteger(number) && number > 0 ? Math.min(number, max) : fallback;
  };
  const sort = typeof input.sort === "string" && (config.sorts as readonly string[]).includes(input.sort) ? input.sort : config.sort;
  return {
    page: integer(input.page, 1, 1_000_000), pageSize: integer(input.pageSize, 6, 100),
    search: kind !== "recurring" && typeof input.search === "string" ? input.search.trim() : "",
    status: typeof input.status === "string" && (config.statuses as readonly string[]).includes(input.status) ? input.status : "all",
    sort, direction: input.direction === "asc" || input.direction === "desc" ? input.direction : config.direction
  };
}

// Each transition starts from the current URL state; only page changes retain page.
export function listHref(path: string, current: ListQuery, patch: ListInput) {
  const params = new URLSearchParams();
  const next = { ...current, ...patch, page: patch.page ?? 1 };
  for (const key of ["page", "pageSize", "search", "status", "sort", "direction"] as const) {
    if (next[key] !== "" && next[key] !== "all") params.set(key, String(next[key]));
  }
  return `${path}?${params}`;
}

export function listRange(meta: Pick<ListMeta, "page" | "pageSize" | "total">) {
  return `${meta.total === 0 ? 0 : (meta.page - 1) * meta.pageSize + 1}-${Math.min(meta.page * meta.pageSize, meta.total)} of ${meta.total}`;
}
