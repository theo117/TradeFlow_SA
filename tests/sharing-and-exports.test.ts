import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { csvCell, csvResponse } from "../lib/csv";
import { createPayfastSignature, validatePayfastNotification } from "../lib/payfast";
import { buildInvoiceEmailUrl } from "../lib/sharing";
import { normalizeRedirectTarget } from "../lib/workflows";

const md5 = (value: string) => createHash("md5").update(value).digest("hex");

describe("email share links", () => {
  it("encodes spaces and line breaks so mail clients show the original text", () => {
    const url = buildInvoiceEmailUrl({
      email: "customer@example.test",
      customerName: "A + B & Co",
      invoiceNumber: "INV-001",
      businessName: "One",
      total: 10,
      invoiceUrl: "https://app.example.test/invoice/1?token=a&b=c",
      pdfUrl: "https://app.example.test/pdf"
    });
    const query = url.slice(url.indexOf("?") + 1);

    expect(query).not.toContain("+");
    // Mail clients percent-decode only; "+" is not a space.
    const [subject, body] = query.split("&").map((part) => decodeURIComponent(part.slice(part.indexOf("=") + 1)));
    expect(subject).toBe("Invoice INV-001 from One");
    expect(body).toContain("Hello A + B & Co,\r\n\r\nYour invoice INV-001 from One is ready.");
    expect(body).toContain("https://app.example.test/invoice/1?token=a&b=c");
  });
});

describe("CSV downloads", () => {
  it.each(["Łukasz 建筑", 'Quote " Co', "Line\r\nbreak", "../up", "\ud800"])("serves a file for customer name %j", (name) => {
    const response = csvResponse(`statement-${name}.csv`, [["a"]]);
    const header = response.headers.get("content-disposition")!;
    expect(header).toMatch(/^attachment; filename="[^"]*"; filename\*=UTF-8''[\w%.~!-]+$/);
  });

  it("keeps the full name in the encoded filename", () => {
    const header = csvResponse("statement-Łukasz.csv", []).headers.get("content-disposition")!;
    expect(decodeURIComponent(header.split("UTF-8''")[1])).toBe("statement-Łukasz.csv");
  });

  it("neutralises formulas but leaves phone numbers and amounts alone", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell('+HYPERLINK("x")')).toBe(`"'+HYPERLINK(""x"")"`);
    expect(csvCell("+27 (82) 000-0000")).toBe("+27 (82) 000-0000");
    expect(csvCell("-12.50")).toBe("-12.50");
    expect(csvCell(-12.5)).toBe("-12.5");
  });
});

describe("redirect targets", () => {
  it.each(["//evil.example", "/\\evil.example", "/\t/evil.example"])("rejects %j", (target) => {
    expect(normalizeRedirectTarget(target)).toBe("/dashboard");
  });
});

describe("PayFast signatures", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("matches PHP urlencode for characters encodeURIComponent leaves alone", () => {
    expect(createPayfastSignature({ name_first: "Thabo's (Pty) ~Ltd!" }, "pass phrase*"))
      .toBe(md5("name_first=Thabo%27s+%28Pty%29+%7ELtd%21&passphrase=pass+phrase%2A"));
  });

  it("accepts a notification with blank fields and rejects a tampered one", async () => {
    vi.stubEnv("PAYFAST_MERCHANT_ID", "10000100");
    vi.stubEnv("PAYFAST_MERCHANT_KEY", "key");
    vi.stubEnv("PAYFAST_PASSPHRASE", "secret");
    const fetch = vi.fn(async () => new Response("VALID"));
    vi.stubGlobal("fetch", fetch);
    const payload = "m_payment_id=1&payment_status=COMPLETE&item_description=&amount_gross=199.00&custom_str3=&name_first=Thabo%27s&name_last=";
    const signature = md5(`${payload}&passphrase=secret`);

    expect(await validatePayfastNotification(`${payload}&signature=${signature}`, signature)).toBe(true);
    expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ body: payload }));
    fetch.mockClear();
    expect(await validatePayfastNotification(`${payload.replace("199", "1")}&signature=${signature}`, signature)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
});
