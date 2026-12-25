import ExcelJS from "exceljs";
import type { ProjectResult } from "./types.ts";

const HEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3A5F" } };
const CHECK_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF7D6" } };
const TODO_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFBE3D6" } };

function styleHeader(sheet: ExcelJS.Worksheet) {
  const row = sheet.getRow(1);
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.fill = HEADER_FILL;
  row.alignment = { vertical: "middle", wrapText: true };
  row.height = 24;
}

export async function writeWorkbook(results: ProjectResult[], path: string) {
  const book = new ExcelJS.Workbook();
  const summary = book.addWorksheet("Summary", { views: [{ state: "frozen", ySplit: 1 }] });
  const sheet = book.addWorksheet("Results", { views: [{ state: "frozen", xSplit: 1, ySplit: 1 }] });

  sheet.columns = [
    { header: "Project", key: "project", width: 24 },
    { header: "Field ID", key: "id", width: 10 },
    { header: "Field", key: "field", width: 26 },
    { header: "Agent's value", key: "value", width: 44 },
    { header: "How the agent got it", key: "how", width: 18 },
    { header: "Source", key: "source", width: 24 },
    { header: "Note", key: "note", width: 60 },
    { header: "Your check", key: "check", width: 14 },
    { header: "Correct value, if wrong", key: "correct", width: 28 },
  ];
  styleHeader(sheet);
  for (const result of results) {
    for (const f of result.fields) {
      const row = sheet.addRow({ project: result.project, id: f.id, field: f.field, value: f.value, how: f.how, note: f.note });
      row.alignment = { vertical: "top", wrapText: true };
      const source = row.getCell("source");
      source.value = { text: f.sourceName, hyperlink: f.sourceUrl };
      source.font = { color: { argb: "FF1155CC" }, underline: true };
      if (f.how === "Not read yet" || f.how === "Not found") row.getCell("how").fill = TODO_FILL;
      const check = row.getCell("check");
      check.fill = CHECK_FILL;
      check.dataValidation = { type: "list", allowBlank: true, formulae: ['"Correct,Wrong,Not sure"'] };
      row.getCell("correct").fill = CHECK_FILL;
    }
  }
  const last = Math.max(sheet.rowCount, 2);
  sheet.autoFilter = { from: "A1", to: `I${last}` };

  summary.columns = [
    { header: "Project", key: "project", width: 30 },
    { header: "Registration no.", key: "regNo", width: 20 },
    { header: "Result", key: "result", width: 60 },
    { header: "Fields filled", key: "filled", width: 14 },
    { header: "You checked", key: "checked", width: 14 },
    { header: "Correct", key: "correct", width: 12 },
    { header: "Accuracy", key: "accuracy", width: 14 },
  ];
  styleHeader(summary);
  let start = 2;
  for (const result of results) {
    const filled = result.fields.filter((f) => !["Not found", "Not read yet", "Needs a person"].includes(f.how)).length;
    const row = summary.addRow({
      project: result.project,
      regNo: result.regNo,
      result: result.error ?? "Read from ORERA",
      filled: result.fields.length ? `${filled} of ${result.fields.length}` : "",
    });
    row.alignment = { vertical: "top", wrapText: true };
    if (result.url) {
      row.getCell("project").value = { text: result.project, hyperlink: result.url };
      row.getCell("project").font = { color: { argb: "FF1155CC" }, underline: true };
    }
    if (result.fields.length) {
      const checks = `Results!$H$${start}:$H$${start + result.fields.length - 1}`;
      start += result.fields.length;
      row.getCell("checked").value = { formula: `COUNTA(${checks})`, result: 0 };
      row.getCell("correct").value = { formula: `COUNTIF(${checks},"Correct")`, result: 0 };
      row.getCell("accuracy").value = { formula: `IF(E${row.number}=0,"Not checked",F${row.number}/E${row.number})`, result: "Not checked" };
      row.getCell("accuracy").numFmt = "0%";
    }
  }
  await book.xlsx.writeFile(path);
}
