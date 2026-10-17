# Historical SQL archive

These five scripts were formerly stored under `supabase/migrations/`. Their
filenames and SQL contents are preserved unchanged for installation history.
They contain ordinary PostgreSQL SQL, not a dependency on Supabase hosting.

They are not automatically executed by CI, application startup, or the production
migration runner. Do not replay them casually: some update existing user
verification and trial data. They are not an adoption or upgrade procedure.

Production schema changes use `npm run db:migrate` and the migrations in
`drizzle/`. Follow the backup and baseline/adoption safeguards in
[production readiness](../../../docs/production-readiness.md#migrations).
The frozen test/adoption fixture is `db/fixtures/canonical-schema.sql`; it is not
the live schema authority and must not be applied before fresh-database migration.
