import { createHash } from "crypto";

export type BillingPlan = "starter" | "pro";
export type PayfastPaymentStatus = "COMPLETE" | "FAILED" | "CANCELLED";

type PayfastFieldValue = string | number | undefined | null;

export function getPayfastConfig() {
  const merchantId = process.env.PAYFAST_MERCHANT_ID;
  const merchantKey = process.env.PAYFAST_MERCHANT_KEY;
  const passphrase = process.env.PAYFAST_PASSPHRASE?.trim();

  if (!merchantId || !merchantKey || !passphrase) {
    throw new Error("Payfast environment variables are not configured.");
  }

  return {
    merchantId,
    merchantKey,
    passphrase,
    processUrl:
      process.env.PAYFAST_PROCESS_URL ?? "https://www.payfast.co.za/eng/process",
    validateUrl:
      process.env.PAYFAST_VALIDATE_URL ?? "https://www.payfast.co.za/eng/query/validate"
  };
}

export function getPlanAmount(plan: BillingPlan) {
  const rawAmount =
    plan === "starter"
      ? process.env.PAYFAST_PLAN_STARTER_AMOUNT
      : process.env.PAYFAST_PLAN_PRO_AMOUNT;

  if (!rawAmount) {
    throw new Error(`Payfast amount for ${plan} is not configured.`);
  }

  const amount = Number(rawAmount);

  if (!Number.isFinite(amount)) {
    throw new Error(`Invalid Payfast amount configured for ${plan}.`);
  }

  return amount.toFixed(2);
}

export function getPlanLabel(plan: BillingPlan) {
  return plan === "starter" ? "Starter" : "Pro";
}

// PayFast hashes PHP urlencode() output, which escapes more than encodeURIComponent.
// Without this, a business name such as "Thabo's Plumbing" breaks the signature.
function phpUrlEncode(value: string) {
  return encodeURIComponent(value)
    .replace(/[!'()*~]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, "+");
}

export function createPayfastSignature(
  fields: Record<string, PayfastFieldValue>,
  passphrase: string
) {
  const payload = Object.entries(fields)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${key}=${phpUrlEncode(String(value))}`)
    .join("&");

  return signPayfastPayload(payload, passphrase);
}

function signPayfastPayload(payload: string, passphrase: string) {
  return createHash("md5")
    .update(`${payload}&passphrase=${phpUrlEncode(passphrase)}`)
    .digest("hex");
}

// Unlike checkout, notifications are signed over every posted field that precedes
// the signature, in order and including blank ones (name_last=, custom_str3=, ...).
export function buildPayfastNotificationPayload(body: string) {
  const entries = [...new URLSearchParams(body)];
  const signatureIndex = entries.findIndex(([key]) => key === "signature");
  return entries
    .slice(0, signatureIndex === -1 ? undefined : signatureIndex)
    .map(([key, value]) => `${key}=${phpUrlEncode(value)}`)
    .join("&");
}

export function parsePayfastPaymentStatus(
  value: string | null
): PayfastPaymentStatus | null {
  if (value === "COMPLETE" || value === "FAILED" || value === "CANCELLED") {
    return value;
  }

  return null;
}

export function getSubscriptionStatusForPayfastPayment(
  status: PayfastPaymentStatus
) {
  if (status === "COMPLETE") {
    return "active";
  }

  if (status === "FAILED") {
    return "past_due";
  }

  return "cancelled";
}

export function addBillingMonth(date: Date) {
  const next = new Date(date);
  next.setMonth(next.getMonth() + 1);
  return next.toISOString();
}

export async function validatePayfastNotification(
  body: string,
  signature: string | null
) {
  if (!signature) {
    return false;
  }

  const { passphrase, validateUrl } = getPayfastConfig();
  const validationBody = buildPayfastNotificationPayload(body);

  if (signPayfastPayload(validationBody, passphrase) !== signature) {
    return false;
  }

  const response = await fetch(validateUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: validationBody
  });

  const text = (await response.text()).trim().toUpperCase();
  return response.ok && text === "VALID";
}
