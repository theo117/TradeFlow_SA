"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { listHref, normalizeListQuery, type ListInput, type ListKind, type ListMeta, type ListQuery } from "@/lib/list-state";

export function useServerList<T>(kind: ListKind, items: T[], pagination?: ListMeta) {
  const router = useRouter();
  const fallback = { ...normalizeListQuery(kind), total: items.length, unfilteredTotal: items.length, totalPages: 1 };
  const meta = pagination ?? fallback;
  const [rows, setRows] = useState(items);
  const [search, setSearchState] = useState(meta.search);
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const draft = useRef(search);
  const sent = useRef(meta.search);
  const latest = useRef(meta);
  const requested = useRef<ListQuery | null>(null);
  const path = `/dashboard/${kind}`;
  useEffect(() => { setRows(items); }, [items]);
  useEffect(() => {
    const target = requested.current;
    const matches = !target || (["pageSize", "search", "status", "sort", "direction"] as const)
      .every((key) => target[key] === meta[key]) && meta.page === Math.min(target.page, meta.totalPages);
    // Ignore an intermediate RSC response while a newer navigation is pending.
    if (!matches && pending) return;
    requested.current = null;
    latest.current = meta;
    if (draft.current === sent.current || !matches) {
      draft.current = sent.current = meta.search;
      setSearchState(meta.search);
    }
  }, [meta, pending]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    let refresh: ReturnType<typeof setTimeout> | undefined;
    const restore = () => {
      clearTimeout(timer.current);
      const restored = normalizeListQuery(kind, Object.fromEntries(new URLSearchParams(window.location.search)));
      requested.current = restored;
      draft.current = sent.current = restored.search;
      setSearchState(restored.search);
      latest.current = { ...latest.current, ...restored };
      // A restored Next.js history entry can retain the previous page's RSC
      // payload. Refresh after its popstate restore, without a document reload.
      refresh = setTimeout(() => startTransition(() => router.refresh()), 0);
    };
    window.addEventListener("popstate", restore);
    return () => { window.removeEventListener("popstate", restore); clearTimeout(refresh); };
  }, [kind, router]);

  function navigate(patch: ListInput, replace = false) {
    clearTimeout(timer.current);
    sent.current = typeof patch.search === "string" ? patch.search : search;
    const href = listHref(path, latest.current, { search, ...patch });
    const target = normalizeListQuery(kind, { ...latest.current, search, ...patch, page: patch.page ?? 1 });
    requested.current = target;
    latest.current = { ...latest.current, ...target };
    startTransition(() => {
      if (replace) router.replace(href, { scroll: false });
      else router.push(href, { scroll: false });
    });
  }
  function setSearch(value: string) {
    draft.current = value;
    setSearchState(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => navigate({ search: value }, true), 300);
  }
  function resetSearch() {
    draft.current = "";
    setSearchState("");
    navigate({ search: "", status: "all" });
  }
  function setPage(value: number | ((current: number) => number)) {
    navigate({ page: typeof value === "function" ? value(meta.page) : value });
  }
  function toggleSort(sort: string, initial: "asc" | "desc" = "asc") {
    navigate({ sort, direction: sort === latest.current.sort ? latest.current.direction === "asc" ? "desc" : "asc" : initial });
  }
  return { rows, setRows, search, setSearch, resetSearch, page: meta.page, setPage, sortKey: meta.sort,
    sortDirection: meta.direction, statusFilter: meta.status, setStatusFilter: (status: string) => navigate({ status }),
    toggleSort, total: meta.total, totalPages: meta.totalPages, pageSize: meta.pageSize, unfilteredTotal: meta.unfilteredTotal, pending };
}
