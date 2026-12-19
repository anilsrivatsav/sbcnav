import { useState } from "react";
import Papa from "papaparse";
import { parseWorkbook, officers } from "./workbook";
import { statuses, empty, type Entry } from "./register";
import { input, primary } from "./controls";

const fields = [
  "task",
  "owner",
  "due",
  "status",
  "feedback",
  "category",
  "section",
] as const;
const labels = [
  "Work description",
  "Officer",
  "TDC (YYYY-MM-DD)",
  "Status",
  "Feedback",
  "Subject",
  "Section",
];

export type ImportMode = "Import CSV" | "Import Excel";
export function ImportForm({
  mode,
  run,
  save,
  busy,
}: {
  mode: ImportMode;
  run: (action: () => Promise<void>) => void;
  save: (items: Entry[]) => void;
  busy: boolean;
}) {
  const [book, setBook] = useState<Entry[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [mapping, map] = useState<number[]>([]);
  async function read(file: File) {
    setRows([]);
    if (file.size > 5000000) throw Error("Choose a CSV under 5 MB.");
    const parsed = Papa.parse<string[]>(await file.text(), {
      skipEmptyLines: "greedy",
    });
    const [head, ...rest] = parsed.data;
    if (
      parsed.errors.length ||
      !rest.length ||
      rest.length > 1000 ||
      rest.some((r) => r.length !== head.length)
    )
      throw Error("Use a CSV with a header and 1–1,000 rows of equal width.");
    const patterns = [
      /^(task|work|work allocation|description|work description)$/i,
      /^(officer|owner|assigned to|assignee|staff|name)$/i,
      /^(tdc|due|due date|deadline|target date)$/i,
      /^status$/i,
      /^(feedback|remarks|comments)$/i,
      /^(subject|category)$/i,
      /^section$/i,
    ];
    const indices = patterns.map((p) =>
      head.findIndex((h) => p.test(h.trim())),
    );
    // Legacy CSVs sometimes called the description "Subject".
    if (indices[0] < 0 && indices[5] >= 0) {
      indices[0] = indices[5];
      indices[5] = -1;
    }
    map(indices);
    setRows(parsed.data);
  }
  const batch = rows.slice(1).map((row) => {
    const item = { ...empty };
    fields.forEach((field, i) => (item[field] = row[mapping[i]]?.trim() || ""));
    item.status =
      statuses.find((s) => s.toLowerCase() === item.status.toLowerCase()) ||
      item.status ||
      "Assigned";
    return item;
  });
  const invalid = batch.findIndex(
    (r) =>
      !r.task ||
      !r.owner ||
      r.task.length > 2000 ||
      r.owner.length > 150 ||
      r.category.length > 150 ||
      r.section.length > 150 ||
      r.feedback.length > 4000 ||
      !statuses.includes(r.status) ||
      (r.due &&
        (!/^\d{4}-\d\d-\d\d$/.test(r.due) ||
          isNaN(Date.parse(r.due)) ||
          new Date(r.due).toISOString().slice(0, 10) !== r.due)),
  );
  const duplicate = mapping.some((n, i) => n >= 0 && mapping.indexOf(n) !== i);

  const excel = mode === "Import Excel";
  const items = excel ? book : batch;
  return (
    <form
      className="grid gap-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        save(items);
      }}
    >
      {mode === "Import Excel" ? (
        <>
          <p>
            Choose the Bengaluru Commercial .xlsx workbook. The first sheet is
            read in your browser. Check the officer and subject for each row
            before saving.
          </p>
          <input
            type="file"
            accept=".xlsx"
            className={input}
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              setBook([]);
              if (f)
                run(async () =>
                  setBook(
                    (await parseWorkbook(f)).map((r) => ({
                      ...empty,
                      ...r,
                    })),
                  ),
                );
            }}
          />
          {book.length > 0 && (
            <>
              <strong>
                {book[0].assigned} · {book.length} works ·{" "}
                {new Set(book.map((r) => r.category)).size} subject groups
              </strong>
              <p>
                Deadlines and feedback start blank. Importing a previously saved
                date and row is blocked.
              </p>
              {officers.map((o) => (
                <details key={o}>
                  <summary className="cursor-pointer rounded-lg bg-accentSoft p-3 font-bold">
                    {o} · {book.filter((r) => r.owner === o).length}
                  </summary>
                  {book
                    .filter((r) => r.owner === o)
                    .map((r) => (
                      <p
                        key={r.source_row}
                        className="my-3 break-words text-sm"
                      >
                        <b>
                          Row {r.source_row} · {r.category}
                        </b>
                        <br />
                        {r.task}
                      </p>
                    ))}
                </details>
              ))}
            </>
          )}
        </>
      ) : (
        <>
          <p className="text-sm">
            Choose a CSV exported from the sheet. Match each column below. Only
            mapped fields are added. Reimporting creates duplicates.
          </p>
          <input
            type="file"
            accept=".csv"
            className={input}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) run(() => read(file));
            }}
          />
          {!!rows.length && (
            <>
              {fields.map((f, i) => (
                <label className="block" key={f}>
                  {labels[i]}
                  {i < 2 ? " *" : ""}
                  <select
                    className={input}
                    value={mapping[i]}
                    onChange={(e) =>
                      map(
                        mapping.map((v, j) =>
                          j === i ? Number(e.target.value) : v,
                        ),
                      )
                    }
                  >
                    <option value={-1}>Skip</option>
                    {rows[0].map((h, j) => (
                      <option key={j} value={j}>
                        {j + 1}. {h}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <p className="text-sm">
                Leave status blank or select In progress or Completed.
              </p>
              {duplicate ? (
                <p>Choose a different column for each field.</p>
              ) : invalid >= 0 ? (
                <p className="text-rose-700">
                  Check the mapping and values in record {invalid + 1}.
                </p>
              ) : (
                <>
                  <strong>Preview · {batch.length} works</strong>
                  {batch.slice(0, 3).map((r, i) => (
                    <p
                      key={i}
                      className="break-words rounded bg-accentSoft p-2 text-sm"
                    >
                      {fields
                        .map((f) =>
                          f === "status" && r.status === "Assigned" ? "" : r[f],
                        )
                        .filter(Boolean)
                        .map((label, index) => (
                          <span key={index} className="allocation-chip">
                            {label}
                          </span>
                        ))}
                    </p>
                  ))}
                </>
              )}
            </>
          )}
        </>
      )}
      <button
        className={primary}
        disabled={
          busy || !items.length || (!excel && (invalid >= 0 || duplicate))
        }
      >
        Import {items.length} works
      </button>
    </form>
  );
}
