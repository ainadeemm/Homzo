import assert from "node:assert/strict";
import { test } from "node:test";
import type { Certificates } from "../src/certificates.ts";
import { buildFields, monthsBetween, unitMix } from "../src/fields.ts";
import type { ListingItem, PortalRecord, Unit } from "../src/types.ts";

const TODAY = "2026-12-25";
const listing: ListingItem = {
  intid: 1, project_Name: "Test Heights", reg_no: "RP/19/2022/00001", projectStartdate: "2022-12-26", projectEnddate: "2026-12-20",
  promotor_Name: "Test Homes", promoterId: 7, unit_count: 2, booking_count: 1, plot_unit_count: 0, plot_booking_count: 0,
};
const unit = (name: string, carpetSqm: number, booked = false): Unit => ({ name, type: "2 BHK", carpetSqm, booked });
const document = (name: string) => ({ id: "1", name, url: `https://example.org/${name}` });

const project = (changes: Partial<PortalRecord> = {}): PortalRecord => ({
  listing, sameName: [], url: "https://example.org/project",
  details: {
    project_Name: listing.project_Name, reg_no: listing.reg_no, projectDesc: null, totalProjectLandArea: "4046.86", projectLandAreaUnit: 1,
    totalOpenParking: 0, totalClosedParking: 0, buildingTypes: null, unitCount: 2, plotUnitCount: 0,
  },
  projectType: "Residential", blocks: [], units: [unit("1", 60, true), unit("2", 61)], extraUnits: [], plots: [], parking: null,
  report: { quarterEnd: "2026-09-30", constructionPercent: 50, spendPercent: 40 }, missedReports: 0,
  registrationCertificate: null, extensionCertificates: [], occupancyCertificates: [], hiddenCompletionFiles: [], ...changes,
});
const certificates = (changes: Partial<Certificates> = {}): Certificates => ({ registration: null, extensions: [], occupancy: [], ...changes });
const extension = (valid_until: string) => ({ registration_no: listing.reg_no, issue_date: null, valid_until, reason: null, unclear: [] });
const occupancy = (kind: "full occupancy" | "part occupancy", issue_date: string) => ({ kind, issue_date, issued_by: "BMC", letter_no: null, covers: null, unclear: [] });

const values = (record: PortalRecord, read: Certificates | null) => Object.fromEntries(buildFields(record, read, TODAY).map((f) => [f.id, f]));

test("an extension moves the possession date, the delay and the validity", () => {
  const f = values(project({ extensionCertificates: [document("Extension certificate")] }), certificates({ extensions: [extension("2027-04-20")] }));
  assert.equal(f["DEL-02"]!.value, "20 Apr 2027");
  assert.equal(f["DEL-05"]!.value, "4");
  assert.equal(f["LAND-11"]!.value, "20 Apr 2027");
  assert.equal(f["ID-05"]!.value, "Under construction");
});

test("an extension that was not read never falls back to the old date", () => {
  for (const read of [null, certificates()]) {
    const f = values(project({ extensionCertificates: [document("Extension certificate")] }), read);
    assert.equal(f["DEL-02"]!.how, "Not read yet");
    assert.equal(f["DEL-05"]!.how, "Not read yet");
    assert.equal(f["LAND-11"]!.how, "Not read yet");
    assert.equal(f["ID-05"]!.value, "Under construction");
  }
});

test("a full occupancy certificate means completed, even after the registration ends", () => {
  const f = values(project({ occupancyCertificates: [document("Occupancy Certificate")] }), certificates({ occupancy: [occupancy("full occupancy", "2026-01-20")] }));
  assert.equal(f["ID-05"]!.value, "Completed");
  assert.equal(f["DEL-05"]!.value, "0");
  assert.match(f["LAND-11"]!.note, /Not a red flag/);
});

test("a part occupancy certificate is not completion", () => {
  const f = values(project({ occupancyCertificates: [document("Occupancy Certificate")] }), certificates({ occupancy: [occupancy("part occupancy", "2026-01-20")] }));
  assert.equal(f["ID-05"]!.value, "Partly completed");
});

test("completion files hidden from the public page are mentioned but not counted", () => {
  const f = values(project({ hiddenCompletionFiles: ["Occupancy Certificate"] }), certificates());
  assert.equal(f["ID-05"]!.value, "Under construction, registration expired");
  assert.match(f["ID-05"]!.note, /not counted/);
});

test("a re-registration shows the first deadline", () => {
  const earlier = { ...listing, reg_no: "RP/19/2018/00001", projectStartdate: "2018-01-01", projectEnddate: "2022-12-20" };
  const otherBuilder = { ...earlier, promoterId: 8 };
  assert.match(values(project({ sameName: [earlier] }), certificates())["DEL-01"]!.note, /RP\/19\/2018\/00001\) ran to 20 Dec 2022/);
  assert.doesNotMatch(values(project({ sameName: [otherBuilder] }), certificates())["DEL-01"]!.note, /re-registration/);
});

test("units listed separately are counted", () => {
  const f = values(project({ extraUnits: [{ name: "3", type: null, carpetSqm: 62, booked: true }] }), certificates());
  assert.equal(f["LAY-03"]!.value, "3");
  assert.equal(f["LAY-04"]!.value, "2 of 3");
});

test("a size that is clearly a typing error is flagged and left out of the range", () => {
  const mix = unitMix([unit("1", 60), unit("2", 8.19), unit("3", 64)]);
  assert.equal(mix.text, "2 BHK: 3 (60.0-64.0 sq m)");
  assert.deepEqual(mix.oddSizes, ["2 (2 BHK, 8.19 sq m)"]);
});

test("months are rounded and never negative", () => {
  assert.equal(monthsBetween("2026-12-20", "2027-04-20"), 4);
  assert.equal(monthsBetween("2024-07-11", "2031-04-29"), 82);
  assert.equal(monthsBetween("2026-12-20", "2026-01-20"), 0);
});
