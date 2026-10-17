import { QuotesTable } from "@/components/dashboard/quotes-table";
import { ResourceHeader } from "@/components/dashboard/resource-header";
import { EmptyState } from "@/components/dashboard/empty-state";
import { getQuoteList } from "@/lib/list-queries";
import type { ListInput } from "@/lib/list-state";
import { currency } from "@/lib/utils";

export default async function QuotesPage({ searchParams }: { searchParams?: Promise<ListInput> }) {
  const { items: quotes, summary, ...pagination } = await getQuoteList(await searchParams);

  return (
    <div className="space-y-6">
      <ResourceHeader
        title="Quotes"
        subtitle="Create, track, and review customer quotes."
        ctaHref="/dashboard/quotes/new"
        ctaLabel="Create quote"
        stats={[
          { label: "Total quotes", value: summary.total },
          {
            label: "Sent quotes",
            value: summary.sent
          },
          {
            label: "Accepted quotes",
            value: summary.accepted
          },
          {
            label: "Total value",
            value: currency(
              summary.value
            )
          }
        ]}
      />

      {summary.total === 0 ? (
        <EmptyState
          title="No quotes yet"
          description="Create your first quote using saved customer and service data."
          ctaHref="/dashboard/quotes/new"
          ctaLabel="Create quote"
        />
      ) : (
        <QuotesTable quotes={quotes} pagination={pagination} />
      )}
    </div>
  );
}
