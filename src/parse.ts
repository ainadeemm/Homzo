import type { Block, Plot, Unit } from "./types.ts";

/** ORERA wraps answers as base64 JSON, sometimes as a JSON string inside JSON. */
export function decodeAnswer(text: string): any {
  let data = JSON.parse(text);
  if (data?.RESPONSE_DATA) {
    data = JSON.parse(Buffer.from(data.RESPONSE_DATA, "base64").toString("utf8"));
    if (typeof data === "string") data = JSON.parse(data);
  }
  return data;
}

export function decodeRequest(postData: string | null): any {
  if (!postData) return null;
  try {
    return JSON.parse(Buffer.from(JSON.parse(postData).REQUEST_DATA, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

const number = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/**
 * One unit looks like
 * "10:A-101:5:85.250:1:8.300:1:0.000:0:1:0.000:0.000:Promoter:Booked:parking".
 * The unit name can itself contain a colon, so the fields after it are counted from the end.
 */
export function parseUnit(text: string, typeNames: Map<number, string>): Unit {
  const parts = text.split(":");
  if (parts.length < 15) throw new Error(`Unexpected unit format on ORERA: "${text}"`);
  const [type, carpet] = parts.slice(-13, -11);
  const status = parts.at(-2)!;
  if (status !== "Booked" && status !== "Available") throw new Error(`Unexpected booking status on ORERA: "${status}"`);
  return {
    name: parts.slice(1, -13).join(":").trim(),
    type: typeNames.get(Number(type)) ?? null,
    carpetSqm: number(carpet),
    booked: status === "Booked",
  };
}

export function parseSaleableUnits(answer: any): { blocks: Block[]; units: Unit[] } {
  const result = answer?.result;
  if (!result?.projectPhBlck) return { blocks: [], units: [] };
  const typeNames = new Map<number, string>((result.unitNameArr ?? []).map((t: any) => [t.id, t.name]));
  const blocks: Block[] = result.projectPhBlck.map((b: any) => ({
    name: String(b.blockName).trim(),
    floors: /\d/.test(b.buildingType ?? "") ? b.buildingType : null,
    levels: (b.filteredLevels ?? []).map((l: any) => String(l.levelName).trim()),
  }));
  const units = (result.mergedCollection3 ?? []).flatMap((level: any) =>
    level.unitInfo ? level.unitInfo.split("|").map((u: string) => parseUnit(u, typeNames)) : [],
  );
  return { blocks, units };
}

export function parseExtraUnits(answer: any): Unit[] {
  return (answer?.result ?? [])
    .filter((u: any) => u.unitName)
    .map((u: any) => ({ name: u.unitName, type: null, carpetSqm: number(u.carpetArea), booked: u.bookingStatus === 1 }));
}

export function parsePlots(answer: any): Plot[] {
  return (answer?.result ?? [])
    .filter((p: any) => p.plotNo)
    .map((p: any) => ({ name: p.plotNo, areaSqm: number(p.area), booked: p.bookingStatus === 1 }));
}

export function parseParking(answer: any): { open: number; covered: number } | null {
  const rows: any[] = answer?.result ?? [];
  if (!rows.length) return null;
  const open = rows.filter((r) => r.parkingType === "Open").length;
  return { open, covered: rows.length - open };
}

/** ORERA has two quarterly report layouts with different names for the same figures. */
export function parseReport(answer: any): { quarterEnd: string; constructionPercent: number | null; spendPercent: number | null } {
  const r = answer?.result;
  if (r?.quarterData) {
    return {
      quarterEnd: r.quarterData.endDate,
      constructionPercent: number(r.quarterData.overallconstPercentage),
      spendPercent: number(r.quarterData.percentageofExpenditure),
    };
  }
  return {
    quarterEnd: r.endDate,
    constructionPercent: number(r.constProgressTillDate),
    spendPercent: number(r.financialProgressTillDate),
  };
}

/** "UTKAL  Greenex " and "Utkal Greenex" are the same name. */
export const normalise = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
