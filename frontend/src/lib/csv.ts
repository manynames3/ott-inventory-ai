export function csvValue(value: unknown): string {
  let text = String(value ?? "");
  // Treat free-form notes and imported identifiers as text in spreadsheet apps.
  if (typeof value === "string" && /^\s*[=+@-]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}
