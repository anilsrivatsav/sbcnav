export const officers = ["DCM", "ACM - II", "ACM/I", "ACM/III", "DRM"];
export const categories = [
  "Passenger Amenities & Freight",
  "Freight",
  "Catering",
  "NFR",
  "Passenger Amenities",
  "PRS and UTS",
  "Parcels",
  "Ticket checking",
  "Pay and Use toilets",
  "Parking",
  "Stores",
  "Train Services",
  "Rail Madad",
  "Computerization - PH 17",
  "Division Issues",
  "CSR issues",
];

export async function parseWorkbook(file: File) {
  if (file.size > 5000000) throw Error("Choose an Excel workbook under 5 MB.");
  const { default: read } = await import("read-excel-file");
  const rows = await read(file);
  return parseWorkbookRows(rows);
}

export function parseWorkbookRows(rows: unknown[][]) {
  const title = String(rows[0]?.[1])
    .trim()
    .match(/^ASSIGNMENT OF WORKS\s*::\s*(\d\d)-(\d\d)-(\d{4})$/i);
  if (!title)
    throw Error(
      "Expected the Bengaluru Assignment of Works title and DD-MM-YYYY date in B1.",
    );
  const assigned = [title[3], title[2], title[1]].join("-");
  if (
    isNaN(Date.parse(assigned)) ||
    new Date(assigned).toISOString().slice(0, 10) !== assigned
  )
    throw Error("Invalid register date.");
  let owner = "",
    category = "";
  const tasks = [];
  for (const [index, row] of rows.entries()) {
    if (!index || row.every((v) => v == null)) continue;
    const serial = String(row[0] ?? "").trim();
    const task = String(row[1] ?? "").trim();
    if (serial === "DRM" && !task && row.slice(2).every((v) => v == null)) {
      owner = "DRM";
      category = "";
      continue;
    }
    if (!task || row.slice(2).some((v) => v != null))
      throw Error("Unexpected data in row " + (index + 1));
    if (officers.includes(task)) {
      owner = task;
      category = "";
      continue;
    }
    if (!serial && categories.includes(task)) {
      category = task;
      continue;
    }
    if (!owner || (!category && owner !== "DRM") || task.length > 2000 || serial.length > 20)
      throw Error("Check the heading or text in row " + (index + 1));
    tasks.push({
      owner,
      category,
      task,
      serial,
      assigned,
      source_row: index + 1,
    });
  }
  if (!tasks.length || tasks.length > 1000)
    throw Error("Expected 1–1,000 assignments.");
  return tasks;
}
