const date = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC" });

export function parseRegister(rows: unknown[][]) {
  const cells = rows.map(row => Array.from({length:23}, (_, i) => row[i]).map(value =>
    value instanceof Date ? date.format(value) : String(value ?? "").replace(/\s+/g, " ").trim()
  ));
  const index = cells.findIndex(row => row[5] === "File No" && row[19] === "Present Status of the Case");
  if (index < 0) throw new Error("Missing register");
  // Serial numbers and file prefixes are filled in ahead of case registration.
  const cases = cells.slice(index + 1).filter(row => row[6] || row.slice(7, 22).some(Boolean));
  return { headers: cells[index], cases };
}

export function summarize(cases: string[][]) {
  const groups = new Map<string, number[]>();
  for (const row of cases) {
    const status = row[19] || "Status not recorded";
    const counts = groups.get(status) ?? [0, 0, 0, 0, 0];
    const source = ["vig", "nonvig"].indexOf(row[3].toLowerCase().replace(/[\s-]/g, ""));
    const type = ["major", "minor"].indexOf(row[4].toLowerCase());
    counts[source < 0 || type < 0 ? 4 : source * 2 + type]++;
    groups.set(status, counts);
  }
  const total = [0, 0, 0, 0, 0];
  const result = Array.from(groups, ([status, counts]) => {
    counts.forEach((count, i) => total[i] += count);
    return [status, ...counts, counts.reduce((a, b) => a + b, 0)];
  });
  return [...result, ["Grand total", ...total, cases.length]];
}

export type DarCase = {
  id?: string;
  fields: string[];
  action: string;
  due: string;
  history: {at:string; status:string}[];
};
export type Register = {version:number; cases:DarCase[]};

export const labels = [
  "Serial no.", "Source", "Registration date", "Vigilance", "Charge type", "File no.",
  "Employee", "Designation", "Office / unit", "Station", "PF no.", "Case brief",
  "Charge sheet issued", "Disciplinary authority", "Suspension date", "Revocation date",
  "Inquiry officer", "Sent to inquiry officer", "IO report submitted", "Current status",
  "Remarks / penalty imposed", "Penalty advice date", "Days (imported)"
];
export const statuses = [
  "Awaiting issue of Charge Sheet", "Charge Sheet Issued", "Awaiting Explanation on Charge Sheet",
  "Pending for Speaking Order", "Charge sheet Dropped", "Kept in abeyance till Court Order",
  "Speaking Order Issued", "Inquiry Officer yet to be nominated", "Under Inquiry with IO",
  "Inquiry Completed and report submitted to DA", "IO Report Submitted",
  "Awaiting Representation on IO Report from CE", "Awaiting Final Order by DA",
  "Awaiting Vetting of Penalty Advice from Sr.DPO", "Penalty advise issued and Case closed",
  "Pending with Railway Board", "Cases closed not dropped in Statement", "Closed"
];
export function closed(row: DarCase) {
  return /^(closed|charge sheet dropped|penalty advi[cs]e issued and case closed|cases closed not dropped in statement)$/i.test(row.fields[19]);
}

export function blank(fields = Array<string>(23).fill("")):DarCase {
  return {fields,action:"",due:"",history:[]};
}

export function today() {
  const now = new Date();
  return new Date(+now - now.getTimezoneOffset()*60000).toISOString().slice(0,10);
}

export const sources = ["AGM Inspection", "Rail Madad", "Refunds", "Report"];

export function newCaseFields(fields:string[], cases:DarCase[]) {
  const result = [...fields];
  const year = result[2].match(/(\d{4})$/)?.[1];
  let last = 0;
  for (const item of cases) {
    const match = item.fields[5].match(/^(?:No\.\s*B\/C\.415\/DAR\/)?(\d+)\/(\d{4})(?:\/|$)/i);
    if (match && match[2] === year) last = Math.max(last, Number(match[1]));
  }
  const serial = String(last+1).padStart(2,"0");
  const initials = fields[6].match(/[\p{L}\p{M}]+/gu)?.map(part=>Array.from(part)[0]).join("").toUpperCase();
  result[0] = year ? serial : "";
  result[5] = year && initials && fields[4] ? `No.B/C.415/DAR/${serial}/${year}/${initials}/${fields[4]}` : "";
  return result;
}

// The workbook only records an authority for these two combinations.
export const designations = ["CCC","CCS","CCCTS","CCTC","CIR-I","CIR-II","CMI","CRS","CS-II","CTI","Dy.CTI","RS-I","Sr.CCTC","Sr.Clerk"];
export function workbookAuthority(designation:string, charge:string) {
  if (designation==="CCTC" && charge==="Minor") return "ACM";
  if (designation==="CCS" && charge==="Major") return "Sr.DCM";
  return "";
}
