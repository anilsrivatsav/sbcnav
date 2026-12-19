"use client";

import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import Papa from "papaparse";
import {
  ArrowLeft,
  CalendarDays,
  ClipboardList,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import { API_URL } from "../../lib/api";

import { parseWorkbook, officers, categories } from "./workbook";
import styles from "./register.module.css";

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
  "focus-ring soft-control inline-flex items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold hover:border-accent/40 disabled:opacity-50";
const primary =
  "focus-ring glass-primary inline-flex items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50";
const input =
  "focus-ring block w-full rounded-xl border border-line bg-surface/80 p-3 text-sm font-normal";
const card = "soft-surface rounded-2xl border p-5";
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

async function request(path = "", method = "GET", body?: unknown) {
  const result = await fetch(API_URL + "/api/work-allocation" + path, {
    method,
    headers: {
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

function registerDate(date: string) {
  return date.split("-").reverse().join("-");
}

function AllocationTable({
  tasks,
  onEdit,
}: {
  tasks: Task[];
  onEdit: (task: Task) => void;
}) {
  return (
    <table className={styles.register} aria-label="Work allocations">
      <thead>
        <tr>
          <th scope="col" className={styles.serial}>Sl. No.</th>
          <th scope="col">Work description</th>
          <th scope="col" className={styles.progress}>Status &amp; feedback</th>
        </tr>
      </thead>
      <tbody>
        {tasks.map((t, index) => {
          const previous = tasks[index - 1];
          const newOfficer =
            !previous || t.assigned !== previous.assigned || t.owner !== previous.owner;
          const feedback = [...t.history].reverse().find((h) => h.feedback)?.feedback;
          return (
            <Fragment key={t.id}>
              {newOfficer && (
                <tr className={styles.officer}>
                  <th colSpan={3}>
                    <div className="flex items-center gap-y-1">
                      <UserRound size={17} className={styles.officerIcon} />
                      <span className="flex-1">{t.owner}</span>
                      {t.assigned && (
                        <time dateTime={t.assigned} className="flex items-center gap-1.5 text-xs font-medium">
                          <CalendarDays size={14} />
                          {registerDate(t.assigned)}
                        </time>
                      )}
                    </div>
                  </th>
                </tr>
              )}
              {t.category && (newOfficer || t.category !== previous.category) && (
                <tr className={styles.category}>
                  <td />
                  <th colSpan={2}>{t.category}</th>
                </tr>
              )}
              <tr className={styles.assignment} onClick={() => onEdit(t)}>
                <td className={styles.serial}>{t.serial}</td>
                <td>
                  <span className="whitespace-pre-line">{t.task}</span>
                  {feedback && (
                    <p className="mt-2 truncate text-sm text-muted">Feedback · {feedback}</p>
                  )}
                </td>
                <td className={styles.progress}>
                  <button
                    type="button"
                    className="focus-ring flex w-full items-center justify-between gap-2 rounded-md text-accentStrong"
                    aria-label={`${t.status}. Update allocation or add feedback for ${t.source_row ? "Excel row " + t.source_row : t.task}`}
                    title="Update allocation or add feedback"
                  >
                    <span
                      className={
                        "rounded-full px-3 py-1 text-xs font-semibold " +
                        (t.status === "Completed"
                          ? "bg-emerald-100 text-emerald-800"
                          : t.status === "Assigned"
                            ? "bg-indigo-100 text-indigo-800"
                            : "bg-amber-100 text-amber-800")
                      }
                    >
                      {t.status}
                    </span>
                    <MessageSquarePlus size={17} />
                  </button>
                  {t.due && (
                    <p className="mt-1.5 text-xs text-muted">Due {registerDate(t.due)}</p>
                  )}
                </td>
              </tr>
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

export default function Register() {
  const [book, setBook] = useState<Entry[]>([]);
  const [officer, setOfficer] = useState("");
  const [section, setSection] = useState("");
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
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    request()
      .then((data) => {
        if (active) setTasks(data);
      })
      .catch((e) => {
        if (active)
          fail(e instanceof Error ? e.message : "Unable to load register.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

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
    <main className="min-h-screen text-ink">
      <header className="allocation-header">
        <div className="mx-auto flex max-w-6xl items-center justify-between p-5">
          <Link
            href="/"
            className="flex items-center gap-3 font-bold tracking-widest"
          >
            <ArrowLeft size={17} /> SBC NAV
          </Link>
        </div>
      </header>
      <div className="mx-auto max-w-6xl px-3 py-6 sm:px-5 sm:py-10">
        <div className="creative-hero soft-surface mb-7 flex flex-wrap items-center justify-between gap-5 border p-6 sm:p-8">
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-widest text-accentStrong">
              SBC Division / Team register
            </p>
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Work Allocation &amp; Feedback
            </h1>
            <p className="mt-3 max-w-lg text-sm leading-relaxed text-muted">A shared space for your team’s priorities, deadlines and progress.</p>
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
          <div className={card + " mx-auto mt-12 max-w-md space-y-5"}>
            <p role="status">
              {loading ? "Loading work allocations…" : "Unable to load work allocations."}
            </p>
            {!loading && (
              <button
                className={primary}
                disabled={busy}
                onClick={() => run(async () => setTasks(await request()))}
              >
                Try again
              </button>
            )}
          </div>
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
                    (filter === s ? "ring-2 ring-accent bg-accentSoft/60" : "")
                  }
                  onClick={() => setFilter(s)}
                >
                  <span className="text-sm text-muted">{s}</span>
                  <strong className="mt-1 block text-3xl">
                    {
                      scoped.filter((t) => s === "All tasks" || t.status === s)
                        .length
                    }
                  </strong>
                </button>
              ))}
            </div>
            <div className="soft-surface rounded-2xl border p-2 sm:p-5">
              <div className="mb-3 grid gap-3 p-1 sm:p-0 md:grid-cols-3">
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
                <div className="py-12 text-center text-muted">
                  <ClipboardList className="mx-auto mb-4" />
                  {tasks.length
                    ? "No matching tasks"
                    : "Create an allocation or import Excel or CSV to get started."}
                </div>
              )}
              {shown.length > 0 && (
                <AllocationTable
                  tasks={shown}
                  onEdit={(t) => open("Update allocation", t)}
                />
              )}
            </div>
          </>
        )}
        {mode && (
          <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40">
            <form
              role="dialog"
              aria-label={mode}
              className="w-full max-w-lg space-y-4 overflow-y-auto bg-surface p-6"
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
                                .map((label) => <span key={label} className="allocation-chip">{label}</span>)}
                            </p>
                          ))}
                        </>
                      )}
                    </>
                  )}
                </>
              ) : (
                <>
                  {entry.source_row && (
                    <p className="text-sm text-muted">
                      Excel row {entry.source_row}
                      {entry.serial && " · Sl. No. " + entry.serial}
                    </p>
                  )}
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
                      {h.author && (
                        <><strong>{h.author}</strong> · </>
                      )}
                      {new Date(h.at).toLocaleString()}
                      <p className="text-muted">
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
