// Spreadsheets execute text starting with these characters as a formula. Phone
// numbers and signed amounts are safe and must stay unchanged.
function neutralizeFormula(value: string | number | boolean | null | undefined) {
  if (typeof value !== "string") return value == null ? "" : String(value);
  return /^[=+\-@\t\r]/.test(value) && !/^[+-]?[\d\s().-]+$/.test(value) ? `'${value}` : value;
}

// Header values must be Latin-1, so send an ASCII fallback plus the RFC 5987 name.
export function attachmentDisposition(filename: string) {
  const clean = filename.replace(/[\u0000-\u001f\u007f/\\]/g, "-").toWellFormed();
  const ascii = clean.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]|["%]/g, "_");
  const encoded = encodeURIComponent(clean).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export function csvCell(value: string | number | boolean | null | undefined) {
  const stringValue = neutralizeFormula(value);
  if (!/[",\n\r]/.test(stringValue)) {
    return stringValue;
  }

  return `"${stringValue.replaceAll('"', '""')}"`;
}

export function csvRows(rows: Array<Array<string | number | boolean | null | undefined>>) {
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

export function csvResponse(filename: string, rows: Array<Array<string | number | boolean | null | undefined>>) {
  return new Response(`${csvRows(rows)}\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": attachmentDisposition(filename)
    }
  });
}
