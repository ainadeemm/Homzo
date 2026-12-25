import { chromium, errors, type Browser, type BrowserContext, type Page, type Response } from "playwright";
import { decodeAnswer, decodeRequest, normalise, parseExtraUnits, parseParking, parsePlots, parseReport, parseSaleableUnits } from "./parse.ts";
import type { DocumentLink, ListingItem, PortalRecord } from "./types.ts";

const LIST_URL = "https://rera.odisha.gov.in/projects/project-list";
const ANSWER_TIMEOUT = 45_000;
/** Pause between actions, so ORERA sees one slow visitor. */
const PAUSE = 1_000;
const RETRY_PAUSE = 10_000;

export class ProjectNotFound extends Error {}
/** ORERA was slow or sent something broken. Worth one more try. */
export class PortalTrouble extends Error {}

/**
 * Reads ORERA like a visitor: it opens pages and clicks tabs in a real browser, and keeps the
 * answers the page itself asked for. It never builds or signs requests of its own.
 */
export class OreraPortal {
  private constructor(
    private readonly browser: Browser,
    private readonly context: BrowserContext,
  ) {}

  static async open(): Promise<OreraPortal> {
    const proxy = process.env.HTTPS_PROXY;
    const browser = await chromium.launch({ proxy: proxy ? { server: proxy } : undefined });
    const context = await browser.newContext({ viewport: { width: 1300, height: 1000 } });
    context.setDefaultTimeout(20_000);
    await context.route(/\.(mp4|jpe?g|png)(\?|$)|~(mp4|jpe?g|png)/i, (route) => route.abort());
    return new OreraPortal(browser, context);
  }

  close() {
    return this.browser.close();
  }

  /** Runs a read again once, after a pause, when ORERA was slow or opened the wrong page. */
  async withRetry<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (!(error instanceof PortalTrouble || error instanceof errors.TimeoutError)) throw error;
      console.log("  ORERA had trouble answering; trying once more.");
      await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE));
      return action();
    }
  }

  /** Finds the project for a registration number or a name. Never guesses between two different projects. */
  async find(query: string): Promise<{ item: ListingItem; sameName: ListingItem[] }> {
    const page = await this.openList();
    try {
      let matches = await this.search(page, query);
      let item = matches.items.find((i) => i.reg_no.toLowerCase() === query.toLowerCase());
      if (item) {
        matches = await this.search(page, item.project_Name);
      } else {
        const exact = matches.items.filter((i) => normalise(i.project_Name) === normalise(query));
        const pool = exact.length ? exact : matches.items;
        const promoters = new Set(pool.map((i) => i.promoterId));
        if (!pool.length) throw new ProjectNotFound(`ORERA has no online project matching "${query}".`);
        if ((!exact.length && matches.total > 1) || promoters.size > 1) {
          const options = pool.map((i) => `${i.project_Name} (${i.reg_no})`).join("; ");
          throw new ProjectNotFound(`ORERA has ${exact.length || matches.total} projects matching "${query}". Run it again with one registration number: ${options}`);
        }
        item = pool.sort((a, b) => (b.projectStartdate ?? "").localeCompare(a.projectStartdate ?? ""))[0]!;
        if (!exact.length) matches = await this.search(page, item.project_Name);
      }
      const chosen = item;
      const sameName = matches.items.filter((i) => i.reg_no !== chosen.reg_no && normalise(i.project_Name) === normalise(chosen.project_Name));
      return { item: chosen, sameName };
    } finally {
      await page.close();
    }
  }

  async read(item: ListingItem, sameName: ListingItem[]): Promise<PortalRecord> {
    const page = await this.openList();
    try {
      await this.search(page, item.reg_no);
      const card = page
        .locator("div.justify-content-between", { hasText: item.reg_no })
        .filter({ has: page.getByText("View Details") })
        .last();
      const [details] = await Promise.all([
        this.answer("ProjectOverview/projectDetails"),
        card.getByText("View Details").click(),
      ]);
      const project = details.result;
      if (project.reg_no !== item.reg_no) {
        throw new PortalTrouble(`ORERA opened ${project.reg_no} instead of ${item.reg_no}. Nothing was saved.`);
      }
      const forProject = (request: any) => String(request?.projectId) === String(item.intid);
      await page.getByText("Details of the Project", { exact: true }).first().waitFor();
      const url = page.url();
      const projectType = await this.labelValue(page, "Project Type");
      const overviewLinks = await this.documentLinks(page);

      const plotted = project.plotUnitCount > 0;
      const [bookings, units, parking] = await Promise.all([
        this.answer(plotted ? "getProjectPlottedBookingDetails" : "getProjectBookingDetails", forProject),
        plotted ? null : this.answer("getProjectSaleableUnitsPreviewDetails", forProject),
        this.answer("getParkingDetails", forProject),
        this.openTab(page, "Booking Status"),
      ]);

      const [documents] = await Promise.all([
        this.answer("ProjectBooking/projectDocument", forProject),
        this.openTab(page, "Documents"),
      ]);
      const documentLinks = await this.documentLinks(page);
      const completionFiles: any[] = documents.completiondocumentData ?? [];

      await Promise.all([this.answer("QprList/getQPRPromoterList", forProject), this.openTab(page, "QPR Details")]);
      await page.waitForTimeout(PAUSE);
      const missedReports = await page.locator(".progress-box.construction-missed").count();
      const submitted = page.locator(".progress-box.construction-submitted");
      const submittedCount = await submitted.count();
      let report = null;
      if (submittedCount) {
        const [reportAnswer] = await Promise.all([
          this.answer(/getQprPreviewDetails|projectQPRdetailsData/),
          submitted.nth(submittedCount - 1).click(),
        ]);
        report = parseReport(reportAnswer);
      }

      const link = (id: unknown, name: string, pool: DocumentLink[]): DocumentLink[] => {
        const found = pool.find((l) => l.id === String(id));
        return found ? [{ ...found, name }] : [];
      };
      return {
        listing: item,
        sameName,
        url,
        details: project,
        projectType,
        ...(units ? parseSaleableUnits(units) : { blocks: [], units: [] }),
        extraUnits: plotted ? [] : parseExtraUnits(bookings),
        plots: plotted ? parsePlots(bookings) : [],
        parking: parseParking(parking),
        report,
        missedReports,
        registrationCertificate: link(project.certificateCopyId, "Registration certificate", overviewLinks)[0] ?? null,
        extensionCertificates: (project.extensionCertificateCopyIds ?? []).flatMap((id: unknown) =>
          link(id, "Extension certificate", overviewLinks),
        ),
        occupancyCertificates: completionFiles.flatMap((f) => link(f.documentID, f.docName, documentLinks)),
        hiddenCompletionFiles: completionFiles.filter((f) => !link(f.documentID, "", documentLinks).length).map((f) => f.docName),
      };
    } finally {
      for (const open of this.context.pages()) await open.close();
    }
  }

  /** Opens a document in ORERA's own viewer and keeps the PDF the viewer loads. */
  async downloadPdf(document: DocumentLink): Promise<Buffer> {
    const page = await this.context.newPage();
    try {
      const [response] = await Promise.all([
        this.context.waitForEvent("response", {
          predicate: (r) => r.ok() && /\/Decrypted\/[^?]*\.pdf/i.test(r.url()),
          timeout: ANSWER_TIMEOUT,
        }),
        page.goto(document.url, { waitUntil: "domcontentloaded" }),
      ]);
      const file = await this.context.request.get(response.url());
      const body = await file.body();
      if (!file.ok() || !body.subarray(0, 1024).includes("%PDF")) throw new Error(`${document.name} did not open as a PDF`);
      return body;
    } finally {
      await page.close();
      await new Promise((resolve) => setTimeout(resolve, PAUSE));
    }
  }

  private async openList(): Promise<Page> {
    const page = await this.context.newPage();
    // ORERA shows a pop-up asking for the visitor's location; it covers the page until it is closed.
    await page.addLocatorHandler(page.locator(".swal2-container"), () => page.locator(".swal2-confirm").click());
    // The first unfiltered list must finish loading, or it can overwrite the search and show another project.
    await Promise.all([
      this.answer("Projects/projectListing", (r) => r?.searchTerm === ""),
      page.goto(LIST_URL, { waitUntil: "domcontentloaded" }),
    ]);
    await page.getByText("View Details").first().waitFor();
    await page.waitForTimeout(PAUSE);
    return page;
  }

  private async search(page: Page, term: string): Promise<{ items: ListingItem[]; total: number }> {
    await page.fill("#searchTerm", term);
    const [answer] = await Promise.all([
      this.answer("Projects/projectListing", (r) => r?.searchTerm === term),
      page.locator('button:text-is("Search")').first().click(),
    ]);
    await page.waitForTimeout(PAUSE);
    return { items: answer.result ?? [], total: answer.total ?? 0 };
  }

  private async openTab(page: Page, name: string) {
    await page.getByText(name, { exact: true }).first().click();
    await page.waitForTimeout(PAUSE);
  }

  private async labelValue(page: Page, label: string): Promise<string | null> {
    const lines = (await page.innerText("body")).split("\n").map((l) => l.trim()).filter(Boolean);
    const start = lines.indexOf("Details of the Project");
    const at = lines.indexOf(label, start);
    return start >= 0 && at >= 0 ? (lines[at + 1] ?? null) : null;
  }

  private documentLinks(page: Page): Promise<DocumentLink[]> {
    return page.$$eval('a[href*="fileId="]', (links) =>
      links.map((a) => {
        const url = (a as HTMLAnchorElement).href;
        return { id: new URL(url).searchParams.get("fileId") ?? "", name: a.textContent?.trim() ?? "", url };
      }),
    );
  }

  /** Waits for the page's own request to ORERA and returns the decoded answer. */
  private async answer(path: string | RegExp, matches: (request: any) => boolean = () => true): Promise<any> {
    const isMatch = (r: Response) => {
      const url = r.url();
      if (r.request().method() !== "POST" && r.request().method() !== "GET") return false;
      if (typeof path === "string" ? !url.endsWith(path) : !path.test(url)) return false;
      return matches(decodeRequest(r.request().postData()));
    };
    const response = await this.context
      .waitForEvent("response", { predicate: isMatch, timeout: ANSWER_TIMEOUT })
      .catch(() => {
        throw new PortalTrouble(`ORERA did not answer in ${ANSWER_TIMEOUT / 1000} seconds (${path}).`);
      });
    const text = await response.text();
    try {
      return decodeAnswer(text);
    } catch {
      throw new PortalTrouble(`ORERA sent an answer the agent could not read (${path}, status ${response.status()}).`);
    }
  }
}
