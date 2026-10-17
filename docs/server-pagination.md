# Server-side list pagination

The customer, quote, invoice and recurring-template list routes now fetch bounded
item pages through `lib/list-queries.ts`. Authentication, tenant guards, overdue
refresh, financial mutations, public document routes, migrations and deployment
configuration are unchanged. No production connection or deployment was made.

## Behavior audit and compatibility

| List | Previous paging / default order | Search (case-insensitive substring) | Filters | Other sorts | Current page size |
| --- | --- | --- | --- | --- | --- |
| Customers | Browser, 6; created newest first | name, email, phone, WhatsApp phone, address | none | name/email | 6 |
| Quotes | Browser, 6; created newest first | customer name/email/phone, full quote UUID, numeric total | all/draft/sent/accepted | customer/total | 6 |
| Invoices | Browser, 6; due date earliest first | invoice number, customer name/email/phone, numeric total | all/draft/sent/paid/overdue/void | customer/total/invoice number | 6 |
| Recurring | Unpaged; next invoice date earliest first | none | none | none exposed | 6 |

Search continues to match the space-joined fields, including substrings spanning
field boundaries. Search input is trimmed for matching. `%`, `_` and backslash
are escaped as literal characters, rather than exposed as SQL wildcards. Empty
terms add no search predicate. `trim_scale(total)::text` matches the previous
`String(Number(total))` for the application's numeric(12,2) amounts, without
introducing trailing `.00` search matches. Internal notes are neither selected nor
searched. Display amounts and snapshot sources are unchanged.

Customer name/email sorts still compare lowercase strings, with null email as an
empty string. Quote/invoice customer sorts retain case and use `Unknown customer`
for absent contacts. Fixed built-in PostgreSQL `en-x-icu` collation preserves
English localeCompare case/accent ordering, verified against the former JavaScript
comparators on disposable PostgreSQL 17. Check that collation exists in the VPS
PostgreSQL installation before a later release (no production check was made):

```sql
SELECT collname FROM pg_collation WHERE collname = 'en-x-icu';
```

The UI does not accept arbitrary SQL or collation identifiers. Text collation is
static, and sort/status inputs use allowlists. An ICU build/version with different
locale rules can affect unusual Unicode ordering; do not silently substitute byte
ordering if the required collation is absent.

Equal sort keys now have explicit stable ordering: created-at descending then ID
ascending for customer/quote/invoice lists; next-date ties use ID ascending for
recurring templates. Previously equal-key order depended on incidental DB order.
This prevents duplicates/omissions between OFFSET pages. Header financial arithmetic
still uses the same Number conversions and ordered per-row additions/divisions;
no SQL financial reaggregation was introduced.

## APIs and SQL shapes

- `getCustomerList(input)`
- `getQuoteList(input)`
- `getInvoiceList(input)`
- `getRecurringList(input)`

Each accepts explicit `page`, `pageSize`, `search`, `status`, `sort`, `direction`
parameters and returns `items`, filtered `total`, `page`, `pageSize`, `totalPages`,
normalized controls, `unfilteredTotal` and whole-tenant `summary` values.

Page size defaults to six and is capped at 100. Invalid/nonpositive page values
become one; invalid/nonpositive page sizes become six. Excessively large page
requests are bounded, then clamped to the last actual page. Empty sets return page
one, zero items and totalPages one. Unknown sorts/statuses/directions safely fall
back. Recurring search/status parameters are ignored because no such controls
previously existed; the normalizer does not add new filtering features.

```sql
SELECT <list columns>
FROM <tenant table> [LEFT JOIN customers ON customer_id = customers.id
                    AND customers.business_id = :business]
WHERE <tenant table>.business_id = :business
  [AND status = :allowlisted_status]
  [AND <joined search text> ILIKE :escaped_literal_substring]
ORDER BY <allowlisted expression>, <stable tie breakers>
LIMIT :bounded_page_size OFFSET :offset;
```

The count query uses the same tenant/search/status predicates and joins. Count and
page queries run concurrently. A request past the last page performs one additional
bounded item query for the clamped page. Concurrent mutations can change independent
read snapshots; subsequent navigation/refresh reconciles results. No cross-request
financial/auth caching was added.

Private invoice listing still completes `syncOverdueInvoices(business.id)` before
item, count or summary reads. Only that business's sent/past-due invoices can change;
public invoice reads do not use this new path.

## Headers, pickers and exports

Header statistics remain whole-tenant values, unaffected by list filters or page.
Customer headers use scoped SQL counts. Quote/invoice/recurring header arithmetic
retains its existing JavaScript financial reductions. Only required status/amount/
frequency columns are read in ordered batches of at most 1,000. This deliberately
retains O(tenant rows) scalar work while bounding server memory and removing full
row objects from client payloads. It increases DB statement count; it is not a
claim that the full request does O(page size) total DB work.

`getCustomerOptions()` is separate and selects **all** authorized customer IDs/names
for quote and recurring creation. Pickers are intentionally unpaginated, so existing
choices remain available. Very large dropdowns are still a separate autocomplete
UX task. Services and their existing picker/table are outside this pagination scope.

Customer/invoice CSV routes retain independent, unpaginated whole-tenant queries.
Exports still include all tenant rows even when a table is filtered, as before.
Invoice CSV exports retain their existing snapshot-derived identity fields.
No export is limited to the visible page.

The old full-list helpers in `lib/queries.ts` remain for regression/baseline
comparison compatibility. No application page or component consumes them now;
tests deliberately use them to verify unchanged outputs and quantify the old cost.

## Frontend flow

`hooks/use-server-list.ts` replaces in-memory filtering/sorting/paging for these
four tables. Other users of `use-list-state.ts` (services) are unchanged.

Controls navigate with Next.js RSC requests and URL parameters, without document
reloads. Search is debounced 300 ms and replaces the current history entry; page,
filter and sort changes push entries. Search/filter/sort reset page to one. Clear
retains sorting and resets search/status. Older search responses do not erase text
entered while a request is in flight. Back/forward restore the URL controls and
refresh list RSC data, avoiding a stale payload observed during browser validation.

The existing desktop/mobile table markup and mutation handlers remain. Pagination
buttons disable while navigation is pending; tables expose aria-busy and existing
result text reports loading. Optimistic row changes are reconciled when fresh
server rows arrive. Successful customer/quote deletion refreshes counts and fetches
replacement rows; an emptied last page is clamped. Quote status changes refresh
filtered results as invoice/recurring mutations already do.

## Measurements and index decision

Disposable PostgreSQL 17, two tenants, 5,000 customers, 5,000 quotes, 5,000 invoices
and 1,000 recurring templates. The new integration fixture invokes actual old and
new helpers on synthetic data. Identity is injected for both, excluding auth query
cost. Times below are single local helper elapsed samples including mapping and
summary work, not pure SQL time or production page speedups.

| List | Items before → after | Serialized bytes before → after | SQL statements before → after | Local elapsed ms before → after |
| --- | --- | --- | --- | --- |
| Customers | 5,000 → 6 | 1,362,621 → 1,850 | 1 → 3 | 41.99 → 21.55 |
| Quotes | 5,000 → 6 | 1,674,964 → 2,239 | 1 → 8 | 45.58 → 41.40 |
| Invoices | 5,000 → 6 | 2,024,981 → 2,621 | 2 → 9 | 58.02 → 34.88 |
| Recurring | 1,000 → 6 | 473,836 → 3,034 | 1 → 4 | 12.03 → 14.33 |

After sizes include the new list metadata and scalar summary; before sizes contain
only the old arrays. These are uncompressed JSON helper results, not wire/RSC sizes.
Recurring page HTML also includes its complete minimal customer picker, excluded
from these item-result measurements. No improvement in recurring helper latency
is demonstrated. Peak RSS was not measured; code bounds item materialization to
page size and financial-header batches to 1,000 records.

Existing business/customer/status/date indexes were inspected. No index/migration
was added. Disposable EXPLAIN ANALYZE for
`quotes WHERE business_id = :id ORDER BY created_at DESC, id ASC LIMIT 6` used
`quotes_business_id_idx` via a bitmap scan and a top-N heapsort, returning six rows
in approximately 1.70 ms on the fixture. This does not establish a need for another
index. At much larger tenant sizes, deep OFFSET, count scans, header scalar work,
and substring search remain potential costs. Assess representative plans before
adding composite or text-search indexes and their write/storage overhead.

## Reproduction and validation

Use only a disposable localhost PostgreSQL 17 admin database named
`pagination_test_admin`:

```bash
PAGINATION_TEST_ADMIN_URL=postgresql://USER:PASSWORD@127.0.0.1:PORT/pagination_test_admin \
PAGINATION_METRICS_FILE=/tmp/tradeflow-pagination-metrics.json \
  npm test -- tests/pagination.test.ts
```

The suite runs migrations in an isolated database and covers all four page/count
APIs, tenant isolation, every supported status and sort direction, old/new search
comparisons, literal wildcards, empty sets, invalid parameters, out-of-range pages,
stable ties, whole-tenant header equivalence, private notes, complete picker fields,
full CSV exports and the large synthetic fixture. Existing H06/H07/H08/H09/H10/H11/
H14/H15 suites remain enabled.

Final validation on the implementation:

- `npm test` with every opt-in DB suite enabled: **193 passed, 15 files, zero skipped**.
  Includes the existing performance, H06/H07/H08/H09/H10/H11/H14/H15 suites and
  ten new pagination tests (nine exercise disposable PostgreSQL 17).
- `npm run typecheck`: passed.
- `npm run build`: passed in an isolated source copy with synthetic environment
  variables and no production environment files; standalone production build.
- Focused ESLint over all changed TypeScript/TSX files: passed, zero warnings.
- `git diff --check`: passed.

Headless Chrome against the local production build and synthetic PostgreSQL data
verified customer deletion/count/refill, paging, history Back, sort, delayed-search
races, reload/Clear and RSC navigation without document reloads; quote status/page/
sort-reset; invoice empty status results and optimistic mark-paid/count/refill;
recurring direct page-two rendering; and complete recurring/quote customer pickers
with the quote submission key retained. These completed checks raised no browser
runtime exceptions.

**Browser validation limitation:** intermittent client transitions remained pending
in headless Chrome despite completed RSC responses. Several passed after resetting
Chrome or moving keyboard focus, but recurring Next-page navigation did not achieve
a reliable passing browser check. Its server query, URL page-two rendering and
integration tests pass. The cause has not been established; this remains a manual
browser verification item before release, rather than a claimed end-to-end pass.
No speculative production workaround was added for that unresolved observation.

## Changed files

- Query/state APIs: `lib/list-queries.ts`, `lib/list-state.ts`.
- Client navigation: `hooks/use-server-list.ts`, `hooks/use-optimistic-delete.ts`.
- Routes: `app/dashboard/customers/page.tsx`, `app/dashboard/quotes/page.tsx`,
  `app/dashboard/invoices/page.tsx`, `app/dashboard/recurring/page.tsx`,
  `app/dashboard/quotes/new/page.tsx`.
- Tables: `components/dashboard/customers-table.tsx`,
  `components/dashboard/quotes-table.tsx`, `components/dashboard/invoices-table.tsx`,
  `components/dashboard/recurring-invoices-table.tsx`.
- Shared controls/forms: `components/dashboard/list-pagination.tsx`,
  `components/dashboard/list-toolbar.tsx`, `components/quotes/quote-builder-form.tsx`.
- Tests: `tests/pagination.test.ts`; `tests/invoice-void.test.ts` only supplies the
  page component's new props argument, preserving every existing assertion.
- Report: `docs/server-pagination.md`.

No migration/index, financial mutation, auth, snapshot, export or deployment
configuration was changed. No production connection or deployment was made.
