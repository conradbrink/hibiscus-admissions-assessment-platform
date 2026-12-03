import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildWorkbook, workbookParts, type Sheet } from "@/lib/enrolment/xlsx";
import { readWorkbook, unzip } from "@/lib/xlsx-read";

/** The first sheet's XML, read straight out of the zip's local entry. */
function sheetOne(book: Buffer): string {
  const name = "xl/worksheets/sheet1.xml";
  const at = book.indexOf(name);
  const compressed = book.readUInt32LE(at - 30 + 18);
  return inflateRawSync(book.subarray(at + name.length, at + name.length + compressed)).toString("utf8");
}

describe("buildWorkbook", () => {
  it("writes a number as a number, so a spreadsheet can add the column up", () => {
    const xml = sheetOne(buildWorkbook([{ name: "S", headers: ["Item", "Change"], rows: [["Paper", -2], ["Chalk", 12.5]] }]));
    expect(xml).toContain('<c r="B2"><v>-2</v></c>');
    expect(xml).toContain('<c r="B3"><v>12.5</v></c>');
  });

  it("keeps text as text, a leading zero and a would-be formula included", () => {
    const xml = sheetOne(buildWorkbook([{ name: "S", headers: ["A"], rows: [["0712345678"], ["=SUM(A1)"]] }]));
    expect(xml).toContain('t="inlineStr"><is><t xml:space="preserve">0712345678</t>');
    expect(xml).toContain('t="inlineStr"><is><t xml:space="preserve">=SUM(A1)</t>');
  });

  it("leaves a cell out rather than write a number that is not one", () => {
    const xml = sheetOne(buildWorkbook([{ name: "S", headers: ["A", "B"], rows: [[Number.NaN, "x"]] }]));
    expect(xml).not.toContain('r="A2"');
    expect(xml).toContain('r="B2"');
  });
});

describe("a report sheet", () => {
  const report: Sheet = {
    name: "Stock",
    headers: ["Item", "Received", "Value", "Change", "Share"],
    rows: [
      ["Paper", "2026-10-01", 1250.5, -2, 0.125],
      ["Chalk", "Never", 80, { value: 3, marked: true }, ""],
      ["Total", "", 1330.5, 1, ""],
    ],
    report: {
      title: "Stock & stores",
      notes: ["Every item", "Taken 3 Dec 2026"],
      groups: [{ label: "What", span: 2 }, { label: "Figures", span: 3 }],
      columns: [{}, { kind: "date" }, { kind: "money" }, { kind: "signed" }, { kind: "percent" }],
      freezeColumns: 1,
      totalRow: true,
    },
  };
  const parts = () => unzip(buildWorkbook([report]));
  const part = (name: string) => parts().get(name)!.toString("utf8");

  it("leaves an import file exactly as it was: no styles, no names, the headers on the first row", () => {
    const names = workbookParts([{ name: "Sheet1", headers: ["A"], rows: [["x"]] }]).map((p) => p.name);
    expect(names).toEqual(["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/worksheets/sheet1.xml"]);
    const plain = unzip(buildWorkbook([{ name: "Sheet1", headers: ["A"], rows: [["x"]] }]));
    expect(plain.get("xl/workbook.xml")!.toString()).not.toContain("definedName");
  });

  it("puts the title and notes over a band, a header, the rows and the total", () => {
    const [sheet] = readWorkbook(buildWorkbook([report]));
    expect(sheet.rows[0]).toEqual(["Stock & stores"]);
    expect(sheet.rows[1]).toEqual(["Every item"]);
    expect(sheet.rows[2]).toEqual(["Taken 3 Dec 2026"]);
    expect(sheet.rows[4]).toEqual(["What", "", "Figures", "", ""]);
    expect(sheet.rows[5]).toEqual(["Item", "Received", "Value", "Change", "Share"]);
    // The date is a real date, read back as the day it was written; "Never" stays text.
    expect(sheet.rows[6]).toEqual(["Paper", "2026-10-01", "1250.5", "-2", "0.125"]);
    expect(sheet.rows[7].slice(0, 4)).toEqual(["Chalk", "Never", "80", "3"]);
    expect(sheet.rows[8][0]).toBe("Total");
  });

  it("keeps the header and the first column on screen, filters every column but the total, and bands the rows", () => {
    const xml = part("xl/worksheets/sheet1.xml");
    expect(xml).toContain('<pane xSplit="1" ySplit="6" topLeftCell="B7" activePane="bottomRight" state="frozen"/>');
    expect(xml).toContain('<autoFilter ref="A6:E8"/>');
    expect(xml).toContain('<mergeCell ref="A5:B5"/><mergeCell ref="C5:E5"/>');
    expect(xml).toContain('<conditionalFormatting sqref="A7:E8">');
    expect(xml).toContain('showGridLines="0"');
    expect(xml).toMatch(/<col min="1" max="1" width="\d+" customWidth="1"\/>/);
    expect(xml).toContain('orientation="landscape"');
    // 1 October 2026 is Excel day 46296.
    expect(xml).toMatch(/<c r="B7" s="\d+"><v>46296<\/v><\/c>/);
  });

  it("styles a marked cell and the total apart from the rest", () => {
    const xml = part("xl/worksheets/sheet1.xml");
    const style = (ref: string) => /s="(\d+)"/.exec(new RegExp(`<c r="${ref}"[^>]*>`).exec(xml)![0])![1];
    expect(style("D8")).not.toBe(style("D7"));
    expect(style("D9")).not.toBe(style("D7"));
    expect(part("xl/styles.xml")).toContain('formatCode="d mmm yyyy"');
  });

  it("names the filter's range and the rows to print on every page", () => {
    const xml = part("xl/workbook.xml");
    expect(xml).toContain(`<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">&apos;Stock&apos;!$A$6:$E$8</definedName>`);
    expect(xml).toContain(`<definedName name="_xlnm.Print_Titles" localSheetId="0">&apos;Stock&apos;!$5:$6</definedName>`);
    expect(part("[Content_Types].xml")).toContain("/xl/styles.xml");
    expect(part("xl/_rels/workbook.xml.rels")).toContain('Target="styles.xml"');
  });

  it("refuses a band that does not cover the columns", () => {
    expect(() => buildWorkbook([{ ...report, report: { ...report.report!, groups: [{ label: "What", span: 2 }] } }])).toThrow(/cover 2 columns but there are 5/);
  });
});
