function doGet(e) {
  const symbol = (e.parameter.symbol || "").trim();
  const monitor = (e.parameter.monitor || "").trim();
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Bridge");
  const rows = sheet.getDataRange().getValues();
  const headers = rows.shift();

  const row = rows.find((entry) => String(entry[0]).trim() === monitor || String(entry[1]).trim() === symbol);

  if (!row) {
    return ContentService
      .createTextOutput(JSON.stringify({ error: "Symbol not found", symbol, monitor }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  const payload = Object.fromEntries(headers.map((header, index) => [header, row[index]]));

  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
