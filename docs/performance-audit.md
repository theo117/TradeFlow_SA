# Performance audit

Scope: standalone Next.js on the VPS, Docker, PostgreSQL, Drizzle, Auth.js and
Caddy. Measurements use synthetic data and isolated local builds. No production
connection, deployment, dependency change or schema migration is involved.

## Findings and decisions

No P0 issue was established. Priorities describe the evidence available in this
audit, not measured production latency.

| Priority | Location and current cost | Impact / confidence | Smallest safe fix and risk | Decision |
| --- | --- | --- | --- | --- |
| P1 | `lib/queries.ts`: `getCustomers`, `getQuotes`, `getInvoices`, `getRecurringInvoiceTemplates` return every tenant row; `hooks/use-list-state.ts` paginates in memory | Transfer, hydration, memory and sorting scale with tenant history; high confidence in unbounded work, production magnitude unknown | Server pagination with matching search, status filters and sort semantics; moderate compatibility risk for tables and creation pickers | Defer to a focused change with browser/search regression coverage; do not silently truncate lists |
| P2 | `getDashboardMetrics` separately counts unpaid and overdue invoices | Duplicate scoped aggregate query; high confidence, one avoidable round trip/scan | Add overdue filtered count to the existing unpaid aggregate; low risk with status/void/tenant regression assertions | Implemented; overdue refresh still precedes reads, financial sums/revenue calculation unchanged |
| P2 | `getQuoteById` rereads the quote solely for internal notes | One redundant query on each private detail; high confidence | Select notes in the initial private query; low risk provided public projection and output never contain them | Implemented with private/public and tenant assertions |
| P2 | `getQuoteDetail` and `getInvoiceDetail` load items then WhatsApp delivery status serially | Independent reads impose two serial waits; high confidence | `Promise.all` after the scoped parent is found; low risk, briefly permits two pool connections rather than one | Implemented; same predicates and snapshot mappings, no shared result cache |
| P2 | Quote/invoice list queries include customer address and WhatsApp fields unused by all list callers | Excess SQL projection and serialized client props on every row; high confidence | Omit those three fields only from list queries; low risk, preserve name/email/phone search data | Implemented; exports, detail documents and delivery paths unchanged |
| P2 | `lib/utils.ts` constructs an Intl formatter on every currency/date call | Repeated ICU setup in table rendering, PDF drawing and sorting; measured locally | Reuse immutable locale/options formatter instances; low risk, retain decimal strings and exact output | Implemented; formatter equivalence tests include values beyond Number precision |
| P2 | Dashboard loads each paid invoice total and reduces Numbers in JavaScript | Unbounded revenue row transfer; high confidence | SQL aggregation would reduce transfer but can change floating-point accumulation/output | Deferred to a separate financial precision review |
| P2 | `lib/auth.ts`, `auth.ts`, dashboard layout and nested query helpers repeat live user/business checks | Multiple authorization DB reads per page; code evidence, no production profile | A request authorization context needs explicit lifecycle/invalidation design | Deferred: auth caching was excluded, session revocation and verification checks remain live |
| P2 candidate | Single-column business/customer/status/date indexes versus combined list/detail predicates | Composite indexes might help large tenants; no representative production distribution or plan establishes benefit | Benchmark `(business_id, created_at)` and customer-specific access on realistic disposable data first; each index adds write/storage cost | No index proposed or added; existing indexes inspected, avoid speculative migrations |
| P3 | `components/dashboard/dashboard-shell.tsx` and table/action client islands | Shell owns mobile state; tables own interactive filters/actions. Server children remain server-rendered | Removing directives wholesale would break interaction; no demonstrated bundle win | Unchanged; no component moved between rendering modes |
| P3 | `router.refresh()` after mutations, server action invalidations | Refreshes reconcile server truth; duplicate transport work was not demonstrated | Requires browser network evidence before removing invalidation | Unchanged |
| P3 | `lib/pdf/text.ts`, `lib/pdf/document.ts` | Font bytes already cached, Unicode fonts embedded only as needed; PDF work is server-only. Logo fetch and long-token wrapping remain potential latency costs | Profile representative logo/Unicode/long-text documents before changing layout or introducing asset caching | Unchanged; existing PDF/visible-glyph tests retained |
| P3 | Dockerfiles, `compose.prod.yml`, `lib/db/index.ts`, middleware, instrumentation | Standalone runtime already excludes full build dependencies; secret exclusions intact; lazy singleton DB pool; middleware limited to dashboard | No measured evidence supports image, pool, logging, resource-limit or Node flag tuning | Unchanged; no new runtime service or health policy |

## Safety boundaries

- No cross-request caching was introduced. No auth state or mutable financial data
  is cached by these changes. Existing React query wrappers are unchanged.
- Tenant predicates, verified-user/sessionVersion checks, throttling, public token
  authorization and audit writes remain unchanged.
- No changes to amounts, pricing, recurring identities, void handling, snapshot
  mappings, password recovery, migrations, billing flags or provider cleanup.
- The invoice aggregate still excludes void/paid rows from outstanding balances.
- Parallel detail reads start only after a document row is found; missing and
  foreign private documents do not trigger those child queries.
- List helpers now omit unused customer address/WhatsApp properties. Repository
  consumers were checked; any external consumer of these internal helpers would
  need review. Auth and financial behavior are not changed.

## Reproducing the query measurement

Use an explicitly disposable localhost PostgreSQL 17 instance with an admin
database named `performance_test_admin`. Never use production credentials.

```bash
PERFORMANCE_TEST_ADMIN_URL=postgresql://USER:PASSWORD@127.0.0.1:PORT/performance_test_admin \
PERFORMANCE_METRICS_FILE=/tmp/tradeflow-performance.json \
  npm test -- tests/performance-queries.test.ts
```

The suite creates and drops its own database, runs the actual migration runner,
seeds two tenants and 1,000 paid invoices plus draft/sent/overdue/void records,
warms each operation, then records seven measured calls. Query counts exclude
authentication because the authenticated identity is injected; all application
queries, overdue updates and snapshot mappings run normally. Times include
JavaScript mapping and assertions, not just PostgreSQL execution. They are local
microbenchmarks, not production page-load or browser responsiveness measurements.

For the baseline, run the same test in an untouched checkout, changing only its
expected dashboard/private-quote budgets from 8/3 to 9/4 and omitting the new
list-projection assertions. No production SQL or data should be involved.

Formatter benchmark: seven batches of 1,000 decimal strings, compare
`new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" }).format(value)`
inside the loop with one formatter constructed outside; report the median.

## Validation and measurements

Baseline: commit `f39b9fb`, with only the measurement test copied into an isolated
checkout. Before/after query measurements below were run sequentially against the
same disposable PostgreSQL 17 container, without a competing production build.
Seven warm calls per operation; authentication is excluded as described above.

| Operation | DB statements before → after | Median local elapsed ms before → after |
| --- | --- | --- |
| Dashboard data (including overdue update) | 9 → 8 | 18.74 → 19.79 |
| Private quote detail | 4 → 3 | 11.83 → 8.71 |
| Public quote detail | 3 → 3 | 9.55 → 7.17 |
| Private invoice detail (including overdue update) | 4 → 4 | 10.50 → 8.24 |

Dashboard round trips decreased, but this small timing sample does **not** show a
dashboard latency improvement. Timing noise and local scheduling limit these
results; no production speedup percentage is inferred. Counts are asserted by
Drizzle's query logger. Statement counts do not include the unchanged live auth
checks performed in real requests. Detail reads use two independent concurrent
child queries; their count is unchanged except for removal of the private note
reread.

Formatter microbenchmark (seven batches, median per 1,000 values): currency
54.99 → 1.05 ms; date 128.93 → 2.32 ms. The earlier audit probe measured currency
66.97 → 0.83 ms, illustrating local variability. This is formatter CPU time, not
end-to-end page latency. A representative list customer JSON object with null
contact fields shrank from 154 to 93 bytes (61 bytes per row); this is uncompressed
object serialization, not a measured HTTP response or RSC compression ratio.

Both isolated Next.js 15.5.24 production builds succeeded. First-load estimates
remain 106 kB for dashboard, 122 kB for invoice/quote lists, and 102 kB shared.
Gzip-compressed client JS across 66 chunks changed from 313,513 to 313,611 bytes
(+98 bytes); no meaningful bundle reduction. Manifest-listed route JS gzip totals:
dashboard 105,576 → 105,576 bytes; invoices 121,826 → 121,835; quotes
121,543 → 121,556. No component was moved off client rendering and no browser
network request reduction is claimed.

Validation:

- `npm run typecheck`: passed on final source.
- Focused ESLint on `lib/queries.ts`, `lib/utils.ts` and the new test: passed.
- `git diff --check`: passed.
- `npm run build`: passed in both baseline and optimized temporary copies without
  local environment files or production credentials.
- Full `npm test` with all ten opt-in DB suites enabled: 172 passed, 11 failed,
  183 total across 14 files. The same baseline run (including the two new
  measurement tests with baseline query budgets) produced 172 passed and the same
  11 failure identifiers and assertion causes. The 181 existing tests therefore
  remain 170 passed / 11 failed. No failure was hidden or expectation weakened.
- Final focused performance/formatter tests: 2 passed, including narrowed list
  properties, exact decimal output, overdue/void accounting, foreign tenant
  rejection, private notes retention and public notes exclusion.
- Existing failures: two migration expectations do not account for the current
  create-submissions table/additional migration; quote creation fixtures omit a
  required string and cause six financial and two snapshot failures; one snapshot
  assertion compares a private object containing internal notes to a public object
  without them. These also occur on untouched baseline code and were not repaired
  in this performance task.

No schema/index changes were made. Fresh migration execution succeeds for the new
performance fixture; the existing fresh/upgrade/baseline suite was run and retains
the two baseline assertion failures above. Docker files, runtime dependencies,
Node flags, resource limits and deployment workflows are unchanged. No Docker
image-size, peak-memory, browser timing or end-to-end PDF timing improvement was
measured or claimed. Existing Unicode/multipage PDF tests remain part of the full
suite. The disposable database container is stopped after validation.

## Changed files and release review

- `lib/queries.ts`: aggregate consolidation, private-note projection, concurrent
  child reads and narrower quote/invoice list projections.
- `lib/utils.ts`: reusable Intl formatters with unchanged options and input types.
- `tests/performance-queries.test.ts`: opt-in disposable DB budgets/output checks,
  formatter equivalence checks, and optional local metrics output.
- `docs/performance-audit.md`: findings, evidence, limitations and reproduction.

No deployment is required immediately, and none was performed. Before a later
normal release, review the narrower internal list-helper result shapes and the
small increase in simultaneous detail-query connections. Resolve or explicitly
track the 11 existing integration failures separately. Server pagination, composite
indexes, revenue aggregation, auth contexts and PDF profiling remain separate
reviews; they were not silently bundled into this change.
