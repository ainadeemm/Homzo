import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeAnswer, parseReport, parseSaleableUnits, parseUnit } from "../src/parse.ts";

const types = new Map([[3, "2 BHK"], [5, "3 BHK"]]);

test("reads a unit with and without parking", () => {
  assert.deepEqual(parseUnit("10:A-101:5:85.250:1:8.300:1:0.000:0:1:0.000:0.000:Promoter:Booked:", types), {
    name: "A-101", type: "3 BHK", carpetSqm: 85.25, booked: true,
  });
  assert.equal(parseUnit("10:002:3:69.216:1:6.986:1:0.000:1:1:0.000:0.000:Land Owner:Available:B2_4.5_2.6_11.700_Covered", types).booked, false);
});

test("keeps a colon inside a unit name", () => {
  assert.equal(parseUnit("10:Villa: 4:3:69.2:1:6.9:1:0:1:1:0:0:Promoter:Booked:", types).name, "Villa: 4");
});

test("stops on a unit it does not understand instead of guessing", () => {
  assert.throws(() => parseUnit("10:A-101:5", types), /Unexpected unit format/);
  assert.throws(() => parseUnit("10:A-101:5:85:1:8:1:0:0:1:0:0:Promoter:Blocked:", types), /Unexpected booking status/);
});

test("keeps a floor code and drops a plain building type", () => {
  const block = (blockName: string, buildingType: string) => ({ blockName, buildingType, filteredLevels: [{ levelName: "Ground" }] });
  const { blocks } = parseSaleableUnits({ result: { projectPhBlck: [block("A\t", "B+G+4"), block("B", "Apartment/Tower")] } });
  assert.deepEqual(blocks.map((b) => [b.name, b.floors]), [["A", "B+G+4"], ["B", null]]);
});

test("reads both quarterly report layouts", () => {
  const expected = { quarterEnd: "2026-09-30", constructionPercent: 40, spendPercent: 30 };
  assert.deepEqual(parseReport({ result: { endDate: "2026-09-30", constProgressTillDate: "40.00", financialProgressTillDate: "30.00" } }), expected);
  assert.deepEqual(parseReport({ result: { quarterData: { endDate: "2026-09-30", overallconstPercentage: "40.00", percentageofExpenditure: "30.00" } } }), expected);
});

test("decodes ORERA's wrapped answers", () => {
  const wrap = (value: unknown) => JSON.stringify({ RESPONSE_DATA: Buffer.from(JSON.stringify(value)).toString("base64") });
  assert.deepEqual(decodeAnswer(wrap({ total: 1 })), { total: 1 });
  assert.deepEqual(decodeAnswer(wrap(JSON.stringify({ total: 1 }))), { total: 1 });
});
