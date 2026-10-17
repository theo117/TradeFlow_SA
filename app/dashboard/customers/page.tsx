import Link from "next/link";
import { CustomersTable } from "@/components/dashboard/customers-table";
import { ResourceHeader } from "@/components/dashboard/resource-header";
import { EmptyState } from "@/components/dashboard/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { getCustomerList } from "@/lib/list-queries";
import type { ListInput } from "@/lib/list-state";

export default async function CustomersPage({ searchParams }: { searchParams?: Promise<ListInput> }) {
  const { items: customers, summary, ...pagination } = await getCustomerList(await searchParams);

  return (
    <div className="space-y-6">
      <ResourceHeader
        title="Customers"
        subtitle="Manage the businesses and contacts you quote for."
        ctaHref="/dashboard/customers/new"
        ctaLabel="Add customer"
        stats={[
          { label: "Total customers", value: summary.total },
          {
            label: "With email",
            value: summary.withEmail
          },
          {
            label: "WhatsApp ready",
            value: summary.whatsappReady
          }
        ]}
      />

      <div className="flex justify-end">
        <Link
          href="/api/export/customers"
          className={buttonVariants({ variant: "secondary" })}
        >
          Export customers CSV
        </Link>
      </div>

      {summary.total === 0 ? (
        <EmptyState
          title="No customers yet"
          description="Add your first customer to start creating quotes with linked contact details."
          ctaHref="/dashboard/customers/new"
          ctaLabel="Add customer"
        />
      ) : (
        <CustomersTable customers={customers} pagination={pagination} />
      )}
    </div>
  );
}
