import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadEnvFile } from "node:process";
import { CertificateReader, ExtensionCertificate, OccupancyCertificate, RegistrationCertificate, type Certificates } from "./certificates.ts";
import { writeWorkbook } from "./excel.ts";
import { buildFields } from "./fields.ts";
import { OreraPortal, ProjectNotFound } from "./portal.ts";
import type { DocumentLink, PortalRecord, ProjectResult } from "./types.ts";

const OUTPUT = "output";

function loadEnv() {
  try {
    loadEnvFile(".env");
  } catch {
    // No .env file: the key may come from the environment instead.
  }
}

async function projectNames(): Promise<string[]> {
  const typed = process.argv.slice(2).join(",");
  const text = typed || (await readFile("projects.txt", "utf8"));
  return text
    .split(/[,\n]/)
    .map((line) => line.replace(/#.*/, "").trim())
    .filter(Boolean);
}

const indiaDate = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** Reads every certificate. One that fails is reported in the sheet and does not stop the others. */
async function readCertificates(portal: OreraPortal, reader: CertificateReader, record: PortalRecord, folder: string) {
  const certificates: Certificates = { registration: null, extensions: [], occupancy: [] };
  const unread: string[] = [];
  const read = async (link: DocumentLink, use: (pdf: Buffer) => Promise<{ registration_no?: string | null }>) => {
    try {
      const pdf = await portal.withRetry(() => portal.downloadPdf(link));
      await writeFile(join(folder, `${link.name.replace(/[^\w ]/g, "")} ${link.id}.pdf`), pdf);
      const found = (await use(pdf)).registration_no;
      if (found && found.replace(/\s/g, "") !== record.listing.reg_no) throw new Error(`it names registration ${found}, not this project's`);
      return true;
    } catch (error) {
      unread.push(`${link.name} (${(error as Error).message})`);
      return false;
    }
  };
  if (record.registrationCertificate) {
    const ok = await read(record.registrationCertificate, async (pdf) => (certificates.registration = await reader.read(pdf, "Registration certificate", RegistrationCertificate)));
    if (!ok) certificates.registration = null;
  }
  for (const link of record.extensionCertificates) {
    let result;
    if (await read(link, async (pdf) => (result = await reader.read(pdf, link.name, ExtensionCertificate)))) certificates.extensions.push(result!);
  }
  for (const link of record.occupancyCertificates) {
    let result;
    const ok = await read(link, async (pdf) => {
      result = await reader.read(pdf, link.name, OccupancyCertificate);
      return {};
    });
    if (ok) certificates.occupancy.push(result!);
  }
  return { certificates, unread };
}

async function run(portal: OreraPortal, reader: CertificateReader | null, query: string): Promise<ProjectResult> {
  const { item, sameName } = await portal.withRetry(() => portal.find(query));
  console.log(`  Found ${item.project_Name} (${item.reg_no})`);
  const record = await portal.withRetry(() => portal.read(item, sameName));
  const folder = join(OUTPUT, item.reg_no.replaceAll("/", "-"));
  let certificates: Certificates | null = null;
  let unread: string[] = [];
  if (reader) {
    await mkdir(folder, { recursive: true });
    ({ certificates, unread } = await readCertificates(portal, reader, record, folder));
  }
  const fields = buildFields(record, certificates, indiaDate(), unread);
  return { query, project: item.project_Name, regNo: item.reg_no, url: record.url, fields };
}

loadEnv();
const names = await projectNames();
if (!names.length) {
  console.error('No projects given. Use: npm run rera -- "Project name, RP/19/2022/00841" or fill in projects.txt.');
  process.exit(1);
}
const reader = process.env.ANTHROPIC_API_KEY ? new CertificateReader() : null;
if (!reader) console.log("No ANTHROPIC_API_KEY set: scanned certificates will be marked 'Not read yet'.");

await mkdir(OUTPUT, { recursive: true });
const portal = await OreraPortal.open();
const results: ProjectResult[] = [];
try {
  for (const query of names) {
    console.log(query);
    try {
      results.push(await run(portal, reader, query));
    } catch (error) {
      const message = (error as Error).message.split("\n")[0]!;
      console.log(`  ${message}`);
      results.push({ query, project: query, regNo: "", url: "", fields: [], error: error instanceof ProjectNotFound ? message : `Failed: ${message}` });
    }
  }
} finally {
  await portal.close();
}
const stamp = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 16).replace(" ", "_").replace(":", "");
const file = join(OUTPUT, `RERA_results_${stamp}.xlsx`);
await writeWorkbook(results, file);
console.log(`\nSaved ${file}`);
if (results.every((r) => r.error)) process.exitCode = 1;
