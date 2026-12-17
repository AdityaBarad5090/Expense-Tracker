"use client";

export function sanitizeCsvCell(value, preserveNumeric = false) {
  if (value === null || value === undefined) return "";
  if (preserveNumeric && typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  const text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    return `'${text}`;
  }
  return text;
}

export function escapeCsvField(value, preserveNumeric = false) {
  const safe = sanitizeCsvCell(value, preserveNumeric);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsvContent(columns, rows) {
  const headerLine = columns
    .map((col) => escapeCsvField(col.label ?? col.key ?? ""))
    .join(",");

  const dataLines = rows.map((row) =>
    columns
      .map((col) => {
        const raw = typeof col.value === "function" ? col.value(row) : row?.[col.key];
        return escapeCsvField(raw, Boolean(col.numeric));
      })
      .join(",")
  );

  return [headerLine, ...dataLines].join("\r\n");
}

export function downloadCsvFile(filename, csvText) {
  const bom = "\uFEFF";
  const blob = new Blob([bom, csvText], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename || "export.csv");
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportRowsToCsv(filename, columns, rows) {
  const csvText = buildCsvContent(columns, rows);
  downloadCsvFile(filename, csvText);
}
