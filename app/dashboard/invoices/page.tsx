import Link from "next/link";
import { EmptyState } from "@/components/dashboard/empty-state";
import { InvoicesTable } from "@/components/dashboard/invoices-table";
import { ResourceHeader } from "@/components/dashboard/resource-header";
import { buttonVariants } from "@/components/ui/button";
import { getInvoiceList } from "@/lib/list-queries";
import type { ListInput } from "@/lib/list-state";
import { currency } from "@/lib/utils";

export default async function InvoicesPage({ searchParams }: { searchParams?: Promise<ListInput> }) {
  const { items: invoices, summary, ...pagination } = await getInvoiceList(await searchParams);

  return (
    <div className="space-y-6">
      <ResourceHeader
        title="Invoices"
        subtitle="Track what is owed, what is overdue, and what has already been paid."
        ctaHref="/dashboard/quotes"
        ctaLabel="Convert quote"
        stats={[
          { label: "Total invoices", value: summary.total },
          { label: "Unpaid", value: summary.unpaid },
          {
            label: "Outstanding value",
            value: currency(
              summary.value
            )
          }
        ]}
      />

      <div className="flex justify-end">
        <Link
          href="/api/export/invoices"
          className={buttonVariants({ variant: "secondary" })}
        >
          Export invoices CSV
        </Link>
      </div>

      {summary.total === 0 ? (
        <EmptyState
          title="No invoices yet"
          description="Convert a quote into an invoice to start billing your customers."
          ctaHref="/dashboard/quotes"
          ctaLabel="Open quotes"
        />
      ) : (
        <InvoicesTable invoices={invoices} pagination={pagination} />
      )}
    </div>
  );
}
