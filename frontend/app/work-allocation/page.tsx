"use client";

import Link from "next/link";
import { useState } from "react";
import Papa from "papaparse";
import {
  ArrowLeft,
  ClipboardList,
  Plus,
  RefreshCw,
  Upload,
  X,
  LockKeyhole,
} from "lucide-react";
import { API_URL } from "../../lib/api";

import { parseWorkbook, officers, categories } from "./workbook";
const statuses = ["Assigned", "In progress", "Completed"];
const fields = ["task", "owner", "due", "status", "feedback"] as const;
const labels = [
  "Task",
  "Assigned to",
  "Due date (YYYY-MM-DD)",
  "Status",
  "Feedback",
];
type Entry = Record<(typeof fields)[number], string> & {
  author: string;
  category: string;
  assigned: string;
  serial: string;
  source_row: number | null;
};
type Task = Omit<Entry, "feedback" | "author"> & {
  id: number;
  version: number;
  history: (Entry & { at: string })[];
};
const button =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50";
const primary =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50";
const input =
  "block w-full rounded-lg border border-slate-300 bg-white p-2 text-sm font-normal focus:outline-indigo-500";
const card = "rounded-2xl bg-white border border-slate-200 p-5 shadow-sm";
const empty: Entry = {
  category: "",
  assigned: "",
  serial: "",
  source_row: null,
  task: "",
  owner: "",
  due: "",
  status: "Assigned",
  feedback: "",
  author: "",
};

export default function Register() {
  const [book, setBook] = useState<Entry[]>([]);
  const [officer, setOfficer] = useState("");
  const [section, setSection] = useState("");
  const [key, setKey] = useState("");
  const [author, setAuthor] = useState("");
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [filter, setFilter] = useState("All tasks");
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("");
  const [selected, select] = useState<Task>();
  const [entry, edit] = useState(empty);
  const [rows, setRows] = useState<string[][]>([]);
  const [mapping, map] = useState<number[]>([]);
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);

  async function request(path = "", method = "GET", body?: unknown) {
    const result = await fetch(API_URL + "/api/work-allocation" + path, {
      method,
      headers: {
        Authorization: "Bearer " + key.trim(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const data = await result.json();
    if (!result.ok)
      throw Error(data.message || data.detail || "Unable to load register.");
    return data;
  }
  async function run(action: () => Promise<void>) {
    fail("");
    setBusy(true);
    try {
      await action();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Connection failed. Try again.");
    } finally {
      setBusy(false);
    }
  }
  function open(next: string, task?: Task) {
    fail("");
    setMode(next);
    setBook([]);
    select(task);
    setRows([]);
    edit(
      task
        ? {
            ...empty,
            task: task.task,
            category: task.category || "",
            assigned: task.assigned || "",
            serial: task.serial || "",
            source_row: task.source_row || null,
            owner: task.owner,
            due: task.due || "",
            status: task.status,
          }
        : empty,
    );
  }
  function save(items: Entry[]) {
    run(async () => {
      const payload = items.map((item) => ({
        ...item,
        author: author.trim(),
        due: item.due || null,
        assigned: item.assigned || null,
      }));
      if (selected)
        await request(
          "/" + selected.id + "/" + selected.version,
          "PUT",
          payload[0],
        );
      else await request("", "POST", payload);
      open("");
      setQuery("");
      setFilter("All tasks");
      setSection("");
      setOfficer("");
      try {
        setTasks(await request());
      } catch {
        fail("Saved. Refresh to load the latest register.");
      }
    });
  }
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
      /^(task|work|work allocation|description|subject)$/i,
      /^(owner|assigned to|assignee|staff|name)$/i,
      /^(due|due date|deadline|target date)$/i,
      /^status$/i,
      /^(feedback|remarks|comments)$/i,
    ];
    map(patterns.map((p) => head.findIndex((h) => p.test(h.trim()))));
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
      r.feedback.length > 4000 ||
      !statuses.includes(r.status) ||
      (r.due &&
        (!/^\d{4}-\d\d-\d\d$/.test(r.due) ||
          isNaN(Date.parse(r.due)) ||
          new Date(r.due).toISOString().slice(0, 10) !== r.due)),
  );
  const duplicate = mapping.some((n, i) => n >= 0 && mapping.indexOf(n) !== i);
  const scoped = tasks?.filter(
    (t) =>
      (!officer || officer === t.owner) && (!section || section === t.category),
  );
  const shown = scoped?.filter(
    (t) =>
      (filter === "All tasks" || filter === t.status) &&
      [
        t.task,
        t.category,
        t.assigned,
        t.serial,
        t.owner,
        ...t.history.map((h) => h.feedback),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  shown?.sort(
    (a, b) =>
      (b.assigned || "").localeCompare(a.assigned || "") ||
      (a.source_row ?? Infinity) - (b.source_row ?? Infinity),
  );
  const alert = error && (
    <p
      role="alert"
      className="my-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800"
    >
      {error}
    </p>
  );
  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="bg-slate-950 text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between p-5">
          <Link
            href="/"
            className="flex items-center gap-3 font-bold tracking-widest"
          >
            <ArrowLeft size={17} /> SBC NAV
          </Link>
          {tasks && (
            <button
              disabled={busy}
              onClick={() => {
                setTasks(null);
                setKey("");
                setAuthor("");
                setQuery("");
                setFilter("All tasks");
                setSection("");
                setOfficer("");
                open("");
              }}
            >
              Lock register · {author}
            </button>
          )}
        </div>
      </header>
      <div className="mx-auto max-w-6xl p-5 py-10">
        <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-widest text-indigo-700">
              SBC Division / Team register
            </p>
            <h1 className="text-3xl font-bold tracking-tight">
              Work Allocation &amp; Feedback
            </h1>
          </div>
          {tasks && (
            <div className="flex flex-wrap gap-2">
              <button
                className={button}
                disabled={busy}
                aria-label="Refresh"
                onClick={() => run(async () => setTasks(await request()))}
              >
                <RefreshCw size={16} />
              </button>
              <button className={button} onClick={() => open("Import Excel")}>
                <Upload size={16} />
                Import Excel
              </button>
              <button className={button} onClick={() => open("Import CSV")}>
                <Upload size={16} />
                Import CSV
              </button>
              <button
                className={primary}
                onClick={() => open("New allocation")}
              >
                <Plus size={17} />
                New allocation
              </button>
            </div>
          )}
        </div>
        {!mode && alert}
        {!tasks ? (
          <form
            className={card + " mx-auto mt-12 max-w-md space-y-5"}
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => setTasks(await request()));
            }}
          >
            <LockKeyhole className="text-indigo-600" />
            <h2 className="text-xl font-bold">Open team register</h2>
            <p className="text-sm text-slate-600">
              Use your team’s key to assign work, review deadlines and record
              feedback. Your name appears on each update.
            </p>
            <label className="block">
              Your name
              <input
                className={input}
                required
                pattern=".*\S.*"
                maxLength={150}
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
              />
            </label>
            <label className="block">
              Team access key
              <input
                type="password"
                className={input}
                required
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
            </label>
            <button className={primary + " w-full"} disabled={busy}>
              Open register
            </button>
          </form>
        ) : (
          <>
            <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {["All tasks", ...statuses].map((s) => (
                <button
                  key={s}
                  aria-pressed={filter === s}
                  className={
                    card +
                    " text-left " +
                    (filter === s ? "ring-2 ring-indigo-600" : "")
                  }
                  onClick={() => setFilter(s)}
                >
                  <span className="text-sm text-slate-600">{s}</span>
                  <strong className="mt-1 block text-3xl">
                    {
                      scoped.filter((t) => s === "All tasks" || t.status === s)
                        .length
                    }
                  </strong>
                </button>
              ))}
            </div>
            <div className={card}>
              <div className="mb-4 grid gap-3 md:grid-cols-3">
                <select
                  aria-label="Officer"
                  className={input}
                  value={officer}
                  onChange={(e) => setOfficer(e.target.value)}
                >
                  <option value="">All officers</option>
                  {Array.from(new Set(tasks.map((t) => t.owner))).map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
                <select
                  aria-label="Category"
                  className={input}
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                >
                  <option value="">All categories</option>
                  {Array.from(
                    new Set(tasks.map((t) => t.category).filter(Boolean)),
                  )
                    .sort()
                    .map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                </select>
                <input
                  type="search"
                  className={input}
                  aria-label="Search"
                  placeholder="Search tasks, staff or feedback"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              {!shown.length && (
                <div className="py-12 text-center text-slate-500">
                  <ClipboardList className="mx-auto mb-4" />
                  {tasks.length
                    ? "No matching tasks"
                    : "Create an allocation or import Excel or CSV to get started."}
                </div>
              )}
              {shown.map((t) => (
                <button
                  key={t.id}
                  className="grid w-full items-center gap-3 border-t py-4 text-left hover:bg-slate-50 md:grid-cols-[2fr_1fr_1fr_1fr]"
                  onClick={() => open("Update allocation", t)}
                >
                  <span className="min-w-0 break-words">
                    <span className="mb-1 block text-xs font-bold text-indigo-700">
                      {[
                        t.category,
                        t.assigned,
                        t.serial ? "No. " + t.serial : "",
                        t.source_row ? "Row " + t.source_row : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <strong className="whitespace-pre-line">{t.task}</strong>
                    <span className="block truncate text-sm text-slate-500">
                      {[...t.history].reverse().find((h) => h.feedback)
                        ?.feedback || "Add feedback"}
                    </span>
                  </span>
                  <span className="break-words">{t.owner}</span>
                  <span className="text-sm">
                    {t.due ? "Due " + t.due : "No deadline"}
                  </span>
                  <span
                    className={
                      "w-fit rounded-full px-3 py-1 text-xs font-bold " +
                      (t.status === "Completed"
                        ? "bg-emerald-100 text-emerald-800"
                        : t.status === "Assigned"
                          ? "bg-indigo-100 text-indigo-800"
                          : "bg-amber-100 text-amber-800")
                    }
                  >
                    {t.status}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
        {mode && (
          <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40">
            <form
              role="dialog"
              aria-label={mode}
              className="w-full max-w-lg space-y-4 overflow-y-auto bg-white p-6"
              onSubmit={(e) => {
                e.preventDefault();
                save(
                  mode === "Import Excel"
                    ? book
                    : mode === "Import CSV"
                      ? batch
                      : [entry],
                );
              }}
            >
              <div className="flex justify-between">
                <h2 className="text-xl font-bold">{mode}</h2>
                <button
                  type="button"
                  disabled={busy}
                  aria-label="Close"
                  onClick={() => open("")}
                >
                  <X />
                </button>
              </div>
              {mode === "Import Excel" ? (
                <>
                  <p>
                    Choose the Bengaluru Commercial .xlsx workbook. The first
                    sheet is read in your browser. Check the officer and
                    category for each row before saving.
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
                        {book[0].assigned} · {book.length} tasks ·{" "}
                        {new Set(book.map((r) => r.category)).size} categories
                      </strong>
                      <p>
                        All start as Assigned with blank deadlines and feedback.
                        Importing a previously saved date and row is blocked.
                      </p>
                      {officers.map((o) => (
                        <details key={o}>
                          <summary className="cursor-pointer rounded-lg bg-indigo-50 p-3 font-bold">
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
              ) : mode === "Import CSV" ? (
                <>
                  <p className="text-sm">
                    Choose a CSV exported from the sheet. Match each column
                    below. Only mapped fields are added. Reimporting creates
                    duplicates.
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
                        Status may be blank, Assigned, In progress or Completed.
                      </p>
                      {duplicate ? (
                        <p>Choose a different column for each field.</p>
                      ) : invalid >= 0 ? (
                        <p className="text-rose-700">
                          Check the mapping and values in record {invalid + 1}.
                        </p>
                      ) : (
                        <>
                          <strong>Preview · {batch.length} tasks</strong>
                          {batch.slice(0, 3).map((r, i) => (
                            <p
                              key={i}
                              className="break-words rounded bg-slate-50 p-2 text-sm"
                            >
                              {fields
                                .map((f) => r[f])
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          ))}
                        </>
                      )}
                    </>
                  )}
                </>
              ) : (
                <>
                  <label className="block">
                    Assignment date
                    <input
                      type="date"
                      className={input}
                      disabled={!!entry.source_row}
                      value={entry.assigned}
                      onChange={(e) =>
                        edit({ ...entry, assigned: e.target.value })
                      }
                    />
                  </label>
                  <label className="block">
                    Work category
                    <input
                      className={input}
                      maxLength={150}
                      list="categories"
                      value={entry.category}
                      onChange={(e) =>
                        edit({ ...entry, category: e.target.value })
                      }
                    />
                  </label>
                  <datalist id="categories">
                    {categories.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </datalist>
                  <datalist id="officers">
                    {officers.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </datalist>
                  {fields.map((f, i) => (
                    <label key={f} className="block">
                      {labels[i]}
                      {f === "status" ? (
                        <select
                          className={input}
                          value={entry.status}
                          onChange={(e) =>
                            edit({ ...entry, status: e.target.value })
                          }
                        >
                          {statuses.map((s) => (
                            <option key={s}>{s}</option>
                          ))}
                        </select>
                      ) : f === "feedback" || f === "task" ? (
                        <textarea
                          className={input}
                          required={f === "task"}
                          maxLength={f === "task" ? 2000 : 4000}
                          value={entry[f]}
                          onChange={(e) =>
                            edit({ ...entry, [f]: e.target.value })
                          }
                        />
                      ) : (
                        <input
                          className={input}
                          list={f === "owner" ? "officers" : undefined}
                          type={f === "due" ? "date" : "text"}
                          required={f === "owner"}
                          maxLength={150}
                          value={entry[f]}
                          onChange={(e) =>
                            edit({ ...entry, [f]: e.target.value })
                          }
                        />
                      )}
                    </label>
                  ))}
                </>
              )}
              {alert}
              <button
                className={primary}
                disabled={
                  busy ||
                  (mode === "Import Excel"
                    ? !book.length
                    : mode === "Import CSV"
                      ? !batch.length || invalid >= 0 || duplicate
                      : !entry.task.trim() || !entry.owner.trim())
                }
              >
                {mode === "Import Excel"
                  ? "Import " + book.length + " tasks"
                  : mode === "Import CSV"
                    ? "Import " + batch.length + " tasks"
                    : "Save allocation"}
              </button>
              {selected && (
                <>
                  <h3 className="font-bold">Update history</h3>
                  {[...selected.history].reverse().map((h, i) => (
                    <article
                      key={i}
                      className="break-words border-t pt-3 text-sm"
                    >
                      <strong>{h.author}</strong> ·{" "}
                      {new Date(h.at).toLocaleString()}
                      <p className="text-slate-500">
                        {h.task} · {h.owner} · {h.status} ·{" "}
                        {h.due || "No deadline"}
                      </p>
                      <p className="whitespace-pre-wrap">{h.feedback}</p>
                    </article>
                  ))}
                </>
              )}
            </form>
          </div>
        )}
      </div>
    </main>
  );
}
