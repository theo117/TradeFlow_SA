import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const currencyFormatter = new Intl.NumberFormat("en-ZA", {
  style: "currency",
  currency: "ZAR"
});
const dateFormatter = new Intl.DateTimeFormat("en-ZA", {
  day: "2-digit",
  month: "short",
  year: "numeric"
});

export function currency(value: number | string) {
  // Intl accepts decimal strings exactly; TypeScript's Intl signature omits strings.
  // This assertion preserves the string at runtime, avoiding a lossy Number conversion.
  return currencyFormatter.format(value as number);
}

export function formatDate(value: string) {
  return dateFormatter.format(new Date(value));
}

export function getBaseUrl() {
  if (process.env.NEXT_PUBLIC_APP_URL) {
    return process.env.NEXT_PUBLIC_APP_URL;
  }

  return "http://localhost:3000";
}

export function toDateInputValue(date: Date) {
  return date.toISOString().slice(0, 10);
}
