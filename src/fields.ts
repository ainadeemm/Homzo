import type { Certificates } from "./certificates.ts";
import type { Block, Confidence, FieldResult, PortalRecord, Unit } from "./types.ts";

const SQM_PER_ACRE = 4046.856;
const SQM = 1;

export const formatDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

/** Rounded calendar months from one date to a later one. Zero if the second date is not later. */
export function monthsBetween(from: string, to: string): number {
  const [a, b] = [new Date(from), new Date(to)];
  const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() + (b.getUTCDate() - a.getUTCDate()) / 30;
  return Math.max(0, Math.round(months));
}

function range(values: number[]) {
  const [low, high] = [Math.min(...values), Math.max(...values)].map((v) => v.toFixed(1));
  return low === high ? `${low} sq m` : `${low}-${high} sq m`;
}

/** Group by type, and set aside sizes far from the middle of their group, which are usually typing errors. */
export function unitMix(units: Unit[]): { text: string; oddSizes: string[] } {
  const groups = Map.groupBy(units, (u) => u.type ?? "Type not given");
  const oddSizes: string[] = [];
  const text = [...groups]
    .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
    .map(([type, members]) => {
      const sizes = members.flatMap((u) => u.carpetSqm || []).sort((a, b) => a - b);
      const middle = sizes[Math.floor(sizes.length / 2)] ?? 0;
      const isOdd = (size: number) => size < middle * 0.4 || size > middle * 2.5;
      if (type !== "Type not given") {
        for (const u of members) if (u.carpetSqm && isOdd(u.carpetSqm)) oddSizes.push(`${u.name} (${type}, ${u.carpetSqm} sq m)`);
      }
      const usual = type === "Type not given" ? sizes : sizes.filter((s) => !isOdd(s));
      return `${type}: ${members.length}${usual.length ? ` (${range(usual)})` : ""}`;
    })
    .join("; ");
  return { text, oddSizes };
}

export function floorsText(blocks: Block[]): string {
  const groups = Map.groupBy(blocks, (b) => b.floors ?? (b.levels.length > 1 ? `${b.levels.length} levels listed` : "floor count not listed"));
  if (groups.size === 1) return `${[...groups.keys()][0]}${blocks.length > 1 ? " in each block" : ""}`;
  return [...groups].map(([floors, members]) => `${members.map((b) => b.name).join(", ")}: ${floors}`).join("; ");
}

/**
 * Turns one project's ORERA record into Homzo fields.
 * `certificates` is null when no Anthropic API key was available to read them.
 */
export function buildFields(record: PortalRecord, certificates: Certificates | null, today: string, unread: string[] = []): FieldResult[] {
  const { listing, details, report } = record;
  const page = { sourceName: "ORERA project page", sourceUrl: record.url };
  const certificateSource = record.registrationCertificate
    ? { sourceName: "Registration certificate", sourceUrl: record.registrationCertificate.url }
    : page;
  const extensionLink = record.extensionCertificates.at(-1);
  const occupancyLink = record.occupancyCertificates[0];
  const rows: FieldResult[] = [];
  const add = (
    id: string,
    field: string,
    value: string | number | null | undefined,
    how: Confidence,
    notes: (string | false | 0 | null | undefined)[] = [],
    source = page,
  ) => {
    const empty = value === null || value === undefined || value === "";
    rows.push({
      id,
      field,
      value: empty ? "Not found" : String(value),
      how: empty ? "Not found" : how,
      ...source,
      note: notes.filter(Boolean).join(" "),
    });
  };

  const registration = certificates?.registration ?? null;
  const unreadNote = unread.length ? `Could not read: ${unread.join("; ")}.` : "The certificate was not read: no Anthropic API key was set.";
  const unclear = (list: string[] | undefined) => list?.length && `Hard to read: ${list.join(", ")}.`;

  // Dates
  const declared = listing.projectEnddate;
  const extensions = (certificates?.extensions ?? []).filter((e) => e.valid_until);
  const latest = extensions.sort((a, b) => a.valid_until!.localeCompare(b.valid_until!)).at(-1);
  const revised = latest?.valid_until ?? null;
  const extensionUnread = record.extensionCertificates.length > extensions.length;
  const validity = revised ?? (extensionUnread ? null : declared);

  // Completion. A document only counts when ORERA's public page shows it.
  const occupancyRead = certificates?.occupancy ?? [];
  const full = occupancyRead.find((o) => o.kind === "full occupancy");
  const part = occupancyRead.find((o) => o.kind === "part occupancy");
  const occupancyUnread = record.occupancyCertificates.length > occupancyRead.length;
  const hidden = record.hiddenCompletionFiles.length
    ? `ORERA's data also lists ${record.hiddenCompletionFiles.join(" and ")}, but its public page does not show the file, so it is not counted. Ask the builder for a copy.`
    : "";

  const earlier = record.sameName
    .filter((p) => p.promoterId === listing.promoterId && (p.projectStartdate ?? "") < (listing.projectStartdate ?? ""))
    .sort((a, b) => a.projectStartdate!.localeCompare(b.projectStartdate!))[0];
  const firstDeadline = earlier?.projectEnddate ?? registration?.earlier_registration?.valid_until ?? null;
  const firstRegNo = earlier?.reg_no ?? registration?.earlier_registration?.registration_no ?? "an earlier number";
  const progress = report?.constructionPercent ?? null;

  let status: string;
  let statusNote = "";
  let statusSource = page;
  if (full) {
    status = "Completed";
    statusNote = `Full occupancy certificate${full.issued_by ? ` from ${full.issued_by}` : ""}${full.letter_no ? `, letter ${full.letter_no}` : ""}${full.issue_date ? `, ${formatDate(full.issue_date)}` : ""}.`;
  } else if (part) {
    status = "Partly completed";
    statusNote = `Part occupancy certificate only${part.covers ? `, covering ${part.covers}` : ""}.`;
  } else if (occupancyLink && occupancyUnread) {
    status = "Completion document uploaded, not read yet";
    statusNote = "Open the certificate to see whether it covers the whole project.";
  } else if (validity && validity < today) {
    status = "Under construction, registration expired";
    statusNote = "No occupancy certificate on ORERA. Check with the builder before treating this as a red flag.";
  } else if (!firstDeadline && !progress && listing.projectStartdate && monthsBetween(listing.projectStartdate, today) <= 6) {
    status = "New launch";
    statusNote = "Registered in the last 6 months with no progress reported.";
  } else {
    status = "Under construction";
  }
  if (occupancyLink) statusSource = { sourceName: occupancyLink.name, sourceUrl: occupancyLink.url };

  // Units
  const plotted = record.plots.length > 0 || details.plotUnitCount > 0;
  const allUnits = [...record.units, ...record.extraUnits];
  const listed = plotted ? record.plots.length : allUnits.length;
  const pageTotal = plotted ? details.plotUnitCount : details.unitCount;
  const total = listed || pageTotal || null;
  const booked = (plotted ? record.plots : allUnits).filter((u) => u.booked).length;
  const pageBooked = plotted ? listing.plot_booking_count : listing.booking_count;
  const area = Number(details.totalProjectLandArea) || null;

  add("ID-01", "Project name", details.project_Name, "Read directly");
  add("ID-02", "ORERA registration no.", details.reg_no, "Read directly");
  add("ID-03", "Promoter / developer", listing.promotor_Name, "Read directly", ["Legal name. ORERA does not give the brand name."]);
  add("ID-04", "Project type", record.projectType, "Read directly", [details.buildingTypes && `Building types: ${details.buildingTypes}.`]);
  add("ID-05", "Project status", status, "Calculated", [statusNote, hidden], statusSource);
  add("ID-06", "Registration date", listing.projectStartdate && formatDate(listing.projectStartdate), "Read directly", [
    registration?.issue_date && registration.issue_date !== listing.projectStartdate && `The certificate is dated ${formatDate(registration.issue_date)}.`,
  ]);

  add("LAY-01", "Towers / blocks", plotted ? "None (plots)" : record.blocks.length || null, "Read directly");
  add("LAY-02", "Floors per tower", plotted ? "None (plots)" : record.blocks.length ? floorsText(record.blocks) : null, "Read directly", [
    !plotted && record.blocks.some((b) => !b.floors && b.levels.length > 1) && "Where ORERA gives no floor code, this counts every level listed, including basement and ground.",
    registration?.floors && `Certificate says ${registration.floors}.`,
  ]);
  add("LAY-03", "Total units", total, "Read directly", [
    record.extraUnits.length > 0 && record.units.length > 0 && `${record.units.length} units listed by floor plus ${record.extraUnits.length} listed separately.`,
    pageTotal !== total && `The Overview tab says ${pageTotal}.`,
    registration?.total_units && registration.total_units !== total && `The certificate says ${registration.total_units}.`,
  ]);
  add("LAY-04", "Units booked", listed ? `${booked} of ${listed}` : pageBooked, "Read directly", [
    "Reported by the promoter.",
    listed > 0 && pageBooked !== booked && `The project list says ${pageBooked}.`,
  ]);
  const mix = unitMix(allUnits);
  const plotSizes = record.plots.flatMap((p) => p.areaSqm || []);
  add(
    "LAY-05",
    "Unit mix",
    plotted ? plotSizes.length && `Plots: ${record.plots.length} (${range(plotSizes)})` : mix.text,
    "Read directly",
    [!plotted && allUnits.length > 0 && "Sizes are carpet area.", mix.oddSizes.length > 0 && `Likely typing errors on ORERA, left out of the size range: ${mix.oddSizes.join(", ")}.`],
  );
  const inSqm = details.projectLandAreaUnit === SQM;
  add("LAY-06", "Units per acre", total && area && inSqm ? (total / (area / SQM_PER_ACRE)).toFixed(1) : null, "Calculated", [
    plotted && "Plots per acre.",
  ]);
  const parkingTotal = { open: details.totalOpenParking ?? 0, covered: details.totalClosedParking ?? 0 };
  const parking = record.parking ?? (parkingTotal.open + parkingTotal.covered > 0 ? parkingTotal : null);
  add("LAY-07", "Parking", parking && `${parking.open} open, ${parking.covered} covered`, "Read directly", [
    parking && !record.parking && "Project total only; ORERA has no space-by-space list.",
    parking && total && parking.open + parking.covered < total && "Fewer spaces than units, so check this with the builder.",
  ]);

  add("DEL-01", "Declared possession date", declared && formatDate(declared), "Read directly", [
    registration?.valid_until && registration.valid_until !== declared && `The certificate says ${formatDate(registration.valid_until)}.`,
    firstDeadline && `This is a re-registration. The first registration (${firstRegNo}) ran to ${formatDate(firstDeadline)}.`,
  ]);
  add(
    "DEL-02",
    "Revised possession date",
    revised ? formatDate(revised) : extensionUnread ? "Extended, new date not read yet" : "None",
    revised ? "Read by AI" : extensionUnread ? "Not read yet" : "Read directly",
    [extensionUnread && !revised && unreadNote, latest?.reason && `Reason: ${latest.reason}.`, unclear(latest?.unclear)],
    extensionLink ? { sourceName: extensionLink.name, sourceUrl: extensionLink.url } : page,
  );
  add("DEL-03", "Construction progress %", progress !== null ? `${progress}%` : "Not reported yet", "Read directly", [
    report && `Quarter ending ${formatDate(report.quarterEnd)}. Reported by the promoter.`,
    report && progress !== null && progress < 100 && progress === report.spendPercent && "Same figure as money spent, so it may not measure physical work.",
    record.missedReports > 0 && `${record.missedReports} quarterly ${record.missedReports === 1 ? "report" : "reports"} missed.`,
  ]);
  add("DEL-04", "Site-visit progress", "Needs a site visit", "Needs a person");

  const finished = full?.issue_date ?? null;
  const delayEnd = finished ?? (validity && validity < today ? today : validity);
  const delayKnown = declared && delayEnd && !(occupancyUnread && !full);
  add("DEL-05", "Delay (months)", delayKnown ? monthsBetween(declared, delayEnd) : "Not calculated yet", delayKnown ? "Calculated" : "Not read yet", [
    !delayKnown && "Needs the date on the extension or occupancy certificate.",
    finished && `Measured to the occupancy certificate, ${formatDate(finished)}.`,
    !finished && delayKnown && validity! < today && "Counted up to today; still not complete.",
    firstDeadline && delayKnown && `About ${monthsBetween(firstDeadline, delayEnd)} months since the first registration's date.`,
  ]);
  add(
    "LAND-11",
    "RERA registration validity",
    validity ? `${formatDate(validity)}${validity < today ? " (passed)" : ""}` : "Extended, new date not read yet",
    validity ? (revised ? "Read by AI" : "Read directly") : "Not read yet",
    [!validity && unreadNote, validity && validity < today && full && "Not a red flag: the project has its occupancy certificate."],
    extensionLink ? { sourceName: extensionLink.name, sourceUrl: extensionLink.url } : page,
  );

  // Extra fields the same certificate answers, for the land and legal agent later.
  add("LAND-01", "Land area", area && `${area} ${inSqm ? "sq m" : "(unit not known)"}`, "Read directly", [area && inSqm && `${(area / SQM_PER_ACRE).toFixed(2)} acres.`]);
  if (registration) {
    const plots = registration.plots.map((p) => `${p.plot}${p.khata ? ` (khata ${p.khata})` : ""}`).join(", ");
    add("LAND-03", "Plot details", [registration.mouza && `Mouza ${registration.mouza}`, plots && `plots ${plots}`].filter(Boolean).join("; "), "Read by AI", [
      unclear(registration.unclear), ...registration.special_conditions,
    ], certificateSource);
    const plan = registration.plan_approval;
    const planText = [plan?.authority, plan?.letter_no && `letter ${plan.letter_no}`, plan?.date && formatDate(plan.date), plan?.valid_until && `valid to ${formatDate(plan.valid_until)}`];
    add("LAND-05", "Building plan approval", planText.filter(Boolean).join(", "), "Read by AI", [
      plan?.valid_until && plan.valid_until < today && !full && "Validity has passed; check for a renewed approval.",
    ], certificateSource);
  } else {
    add("LAND-03", "Plot details", "Not read yet", "Not read yet", [unreadNote], certificateSource);
    add("LAND-05", "Building plan approval", "Not read yet", "Not read yet", [unreadNote], certificateSource);
  }
  return rows;
}
