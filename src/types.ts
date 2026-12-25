/** Raw ORERA answers for one project, limited to the parts the agent uses. */
export interface ListingItem {
  intid: number;
  project_Name: string;
  reg_no: string;
  projectStartdate: string | null;
  projectEnddate: string | null;
  promotor_Name: string;
  promoterId: number;
  unit_count: number;
  booking_count: number;
  plot_unit_count: number;
  plot_booking_count: number;
}

export interface ProjectDetails {
  project_Name: string;
  reg_no: string;
  projectDesc: string | null;
  totalProjectLandArea: string | null;
  projectLandAreaUnit: number;
  totalOpenParking: number | null;
  totalClosedParking: number | null;
  buildingTypes: string | null;
  unitCount: number;
  plotUnitCount: number;
}

/** A unit from the floor-by-floor list on the Booking Status tab. */
export interface Unit {
  name: string;
  type: string | null;
  carpetSqm: number | null;
  booked: boolean;
}

export interface Block {
  name: string;
  /** Such as "B+G+4". Null when ORERA only says "Apartment/Tower" or "Duplex". */
  floors: string | null;
  levels: string[];
}

export interface Plot {
  name: string;
  areaSqm: number | null;
  booked: boolean;
}

export interface QuarterlyReport {
  quarterEnd: string;
  constructionPercent: number | null;
  spendPercent: number | null;
}

export interface DocumentLink {
  id: string;
  name: string;
  url: string;
}

/** Everything read from ORERA for one project. No phones, emails or bank details. */
export interface PortalRecord {
  listing: ListingItem;
  /** Other registrations on ORERA with the same project name. */
  sameName: ListingItem[];
  url: string;
  details: ProjectDetails;
  projectType: string | null;
  blocks: Block[];
  units: Unit[];
  /** Units ORERA lists separately, without a floor or BHK type. */
  extraUnits: Unit[];
  plots: Plot[];
  parking: { open: number; covered: number } | null;
  report: QuarterlyReport | null;
  missedReports: number;
  registrationCertificate: DocumentLink | null;
  extensionCertificates: DocumentLink[];
  occupancyCertificates: DocumentLink[];
  /** Occupancy or completion files in ORERA's data that its public page doesn't show. */
  hiddenCompletionFiles: string[];
}

export type Confidence = "Read directly" | "Calculated" | "Read by AI" | "Not found" | "Needs a person" | "Not read yet";

export interface FieldResult {
  id: string;
  field: string;
  value: string;
  how: Confidence;
  sourceName: string;
  sourceUrl: string;
  note: string;
}

export interface ProjectResult {
  query: string;
  project: string;
  regNo: string;
  url: string;
  fields: FieldResult[];
  error?: string;
}
