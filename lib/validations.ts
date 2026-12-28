import { z } from "zod";
import { MAX_QUOTE_QUANTITY, quoteMoneyToCents } from "@/lib/quote-money";

// Messages here are shown to users. IDs use guid(): Zod 4's uuid() also checks
// version bits, which would reject identifiers PostgreSQL accepts.
const emailSchema = z.email("Enter a valid email address.");
const nameSchema = z.string().min(2, "Name must be at least 2 characters.");
const customerIdSchema = z.guid("Choose a customer.");

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(6)
});

export const registerSchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  email: emailSchema,
  password: z.string().min(10)
});

export const forgotPasswordSchema = z.object({
  email: emailSchema
});

export const resetPasswordSchema = z.object({
  token: z.string().min(20),
  password: z.string().min(10)
});

export const customerSchema = z.object({
  name: nameSchema,
  email: emailSchema.optional().or(z.literal("")),
  phone: z.string().optional(),
  whatsappPhone: z.string().optional(),
  whatsappOptIn: z.boolean().default(false),
  address: z.string().optional()
});

export const serviceSchema = z.object({
  name: nameSchema,
  description: z.string().optional(),
  price: z.coerce.number("Enter a valid price.").min(0, "Price cannot be negative.")
});

// Legacy/browser amounts are validated when present, but never used for pricing.
const submittedQuoteMoneySchema = z.number().refine((value) => {
  try {
    quoteMoneyToCents(value);
    return true;
  } catch {
    return false;
  }
}, "Quote amounts must be non-negative, within the supported limit, and have at most two decimal places.");

export const quoteQuantitySchema = z.number("Enter a valid quantity.")
  .int("Quantity must be a whole number.")
  .min(1, "Quantity must be at least 1.")
  .max(MAX_QUOTE_QUANTITY, "Quantity is too large.");

export const quoteItemSchema = z.object({
  service_id: z.guid("Choose a service for every line."),
  quantity: quoteQuantitySchema,
  price: submittedQuoteMoneySchema.optional(),
  subtotal: submittedQuoteMoneySchema.optional()
});

export const quoteSchema = z.object({
  notes: z.string().max(10000, "Notes must be at most 10,000 characters.").optional(),
  customerId: customerIdSchema,
  status: z.enum(["draft", "sent"]),
  items: z.array(quoteItemSchema).min(1, "Add at least one service.")
});

export const invoiceStatusSchema = z.enum(["draft", "sent", "paid", "overdue", "void"]);

export const convertQuoteToInvoiceSchema = z.object({
  quoteId: z.guid("Quote not found."),
  dueDate: z.iso.date("Enter a valid due date.")
});

export const recurringInvoiceTemplateSchema = z.object({
  customerId: customerIdSchema,
  name: nameSchema,
  description: z.string().min(2, "Description must be at least 2 characters."),
  frequency: z.enum(["monthly", "quarterly", "annually"]),
  total: z.coerce.number("Enter a valid amount.").min(0.01, "Amount must be greater than zero."),
  nextInvoiceDate: z.iso.date("Enter a valid next invoice date."),
  paymentTermsDays: z.coerce.number("Enter valid payment terms.")
    .int("Payment terms must be whole days.")
    .min(0, "Payment terms must be between 0 and 90 days.")
    .max(90, "Payment terms must be between 0 and 90 days.")
});
