"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ChartNoAxesColumn,
  List,
  LockKeyhole,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { API_URL } from "../../lib/api";
import { Summary } from "./Summary";
import { WorkTable, type WorkAction } from "./WorkTable";
import { WorkEditor, Details } from "./WorkEditor";
import { FiltersBar } from "./FiltersBar";
import { ImportForm, type ImportMode } from "./ImportForm";
import { button, input, primary } from "./controls";
import {
  allWorks,
  filterWorks,
  type Entry,
  type Feedback,
  type Work,
  type Filters,
} from "./register";
import styles from "./register.module.css";

type Mode = WorkAction | ImportMode | "New work" | "Trash" | "";
type View = "Summary" | "All works" | "Trash";

async function request(path = "", method = "GET", body?: unknown, password = "") {
  const result = await fetch(API_URL + "/api/work-allocation" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(password && { Authorization: "Bearer " + password }),
    },
    redirect: "error",
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const data = await result.json();
  if (!result.ok)
    throw Error(
      data.message ||
        (typeof data.detail === "string"
          ? data.detail
          : "Check the values and try again."),
    );
  return data;
}

function versionPath(work: Work) {
  return "/" + work.id + "/" + work.version;
}

export default function Register() {
  const [tasks, setTasks] = useState<Work[] | null>(null);
  const [trash, setTrash] = useState<Work[]>([]);
  const [view, setView] = useState<View>("Summary");
  const [filters, setFilters] = useState<Filters>(allWorks);
  const [mode, setMode] = useState<Mode>("");
  const [password, setPassword] = useState("");
  const [selected, select] = useState<Work>();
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
        if (active) fail(e.message || "Unable to load register.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function run(action: () => Promise<void>) {
    if (busy) return false;
    setBusy(true);
    fail("");
    try {
      await action();
      return true;
    } catch (e) {
      fail(e instanceof Error ? e.message : "Unable to load register.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function reload() {
    setTasks(await request());
  }
  function show(values: Partial<Filters>) {
    setTrash([]);
    setFilters({ ...allWorks, ...values });
    setView("All works");
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function open(next: Mode, work?: Work) {
    fail("");
    setPassword("");
    select(work);
    setMode(next);
  }
  function unlock(value: string) {
    run(async () => {
      if (mode === "Trash") {
        setTrash(await request("?deleted=true", "GET", undefined, value));
        setFilters(allWorks);
        setView("Trash");
        open("");
        return;
      }
      if (selected) {
        select(await request(versionPath(selected), "GET", undefined, value));
      } else {
        await request("/authorize", "POST", undefined, value);
      }
      setPassword(value);
    });
  }
  async function afterChange(restored?: Work) {
    if (restored) setTrash((rows) => rows.filter((row) => row.id !== restored.id));
    open("");
    try {
      await reload();
    } catch {
      fail("Saved. Refresh to load the latest register.");
    }
  }
  function saveFeedback(work: Work, entry: Feedback) {
    return run(async () => {
      await request(versionPath(work) + "/feedback", "POST", {
        feedback: entry.feedback,
        due: entry.due === "" ? null : entry.due,
      });
      await afterChange();
    });
  }
  function save(items: Entry[], work?: Work) {
    return run(async () => {
      const payload = items.map((item) => ({
        ...item,
        due: item.due || null,
        assigned: item.assigned || null,
      }));
      if (work) await request(versionPath(work), "PUT", payload[0], password);
      else {
        await request("", "POST", payload, password);
        show({});
      }
      await afterChange();
    });
  }
  function changeVisibility(work: Work) {
    run(async () => {
      const restore = !!work.deleted_at;
      await request(
        versionPath(work) + (restore ? "/restore" : ""),
        restore ? "POST" : "DELETE",
        undefined,
        password,
      );
      await afterChange(restore ? work : undefined);
    });
  }

  const source = view === "Trash" ? trash : tasks || [];
  const shown = view === "Summary" ? [] : filterWorks(source, filters);
  const alert = error && (
    <div
      role="alert"
      className="my-3 rounded-xl bg-accentSoft p-3 text-sm font-semibold"
    >
      {error}
    </div>
  );
  const imports = ["Import Excel", "Import CSV"] as const;
  const tabs = ["Summary", "All works", "Trash"] as const;
  return (
    <>
      <header className="allocation-header">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-3 px-4 py-3 sm:px-8">
          <Link
            className="focus-ring mr-auto flex items-center gap-2 font-bold text-accentStrong"
            href="/"
          >
            <ArrowLeft size={17} />
            SBC NAV
          </Link>
          <div className="flex items-center gap-4 text-sm font-semibold">
            {imports.map((label) => (
              <button
                key={label}
                className="focus-ring flex items-center gap-1.5 hover:text-accentStrong"
                disabled={busy || !tasks}
                onClick={() => open(label)}
              >
                <Upload size={14} />
                {label}
              </button>
            ))}
            <button
              className="focus-ring rounded-full p-2 hover:bg-accentSoft"
              title="Refresh"
              aria-label="Refresh"
              disabled={busy || loading}
              onClick={() => view === "Trash" ? open("Trash") : run(reload)}
            >
              <RefreshCw
                size={16}
                className={busy || loading ? "animate-spin" : ""}
              />
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1400px] px-4 pb-12 pt-7 sm:px-8">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-widest text-accentStrong">
              SBC Division / Team register
            </p>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              Work Allocation &amp; Feedback
            </h1>
          </div>
          <button
            className={primary}
            disabled={!tasks || busy}
            onClick={() => open("New work")}
          >
            <Plus size={17} /> New work
          </button>
        </div>
        {!mode && alert}
        {!tasks ? (
          <div className="soft-surface border p-8 text-center">
            {loading ? (
              "Loading work allocations…"
            ) : (
              <>
                <p>Unable to load work allocations.</p>
                <button
                  className={button + " mt-4"}
                  disabled={busy}
                  onClick={() => run(() => reload())}
                >
                  Try again
                </button>
              </>
            )}
          </div>
        ) : (
          <>
            <nav
              className={"soft-surface mb-5 border " + styles.tabs}
              aria-label="Register views"
            >
              {tabs.map((tab, i) => {
                const Icon = [ChartNoAxesColumn, List, Trash2][i];
                return (
                  <button
                    className="focus-ring"
                    key={tab}
                    aria-pressed={view === tab}
                    disabled={busy}
                    onClick={() => {
                      if (tab === "Trash") open("Trash");
                      else if (tab === "Summary") {
                        setTrash([]);
                        setView(tab);
                      }
                      else show({});
                    }}
                  >
                    <Icon size={16} />
                    {tab}
                    {tab === "All works" && <strong>{tasks.length}</strong>}
                  </button>
                );
              })}
            </nav>
            {view === "Summary" ? (
              <Summary works={tasks} show={show} />
            ) : (
              <section className="soft-surface border">
                <FiltersBar
                  works={source}
                  filters={filters}
                  setFilters={setFilters}
                  count={shown.length}
                />
                {shown.length ? (
                  <WorkTable
                    works={shown}
                    open={open}
                    busy={busy}
                    saveFeedback={saveFeedback}
                  />
                ) : (
                  <p className="p-10 text-center text-sm text-muted">
                    {view === "Trash" && !trash.length
                      ? "Trash is empty."
                      : "No works match these filters."}
                  </p>
                )}
              </section>
            )}
          </>
        )}
      </main>
      {mode && (
        <dialog
          ref={(node) => {
            if (node && !node.open) node.showModal();
          }}
          aria-labelledby="work-dialog"
          onCancel={(e) => {
            e.preventDefault();
            if (!busy) open("");
          }}
          className={styles.dialog + (password ? "" : " " + styles.unlock)}
        >
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 id="work-dialog" className="text-xl font-bold">
              {mode}
            </h2>
            <button
              className="focus-ring rounded-full p-2 hover:bg-accentSoft"
              disabled={busy}
              aria-label="Close"
              onClick={() => open("")}
            >
              <X size={18} />
            </button>
          </div>
          {alert}
          {!password ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const field = e.currentTarget.elements.namedItem("password") as HTMLInputElement;
                unlock(field.value);
                field.select();
              }}
            >
              <label className="block text-sm font-semibold">
                Work allocation password
                <input
                  autoFocus
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  className={input}
                  maxLength={256}
                  required
                  readOnly={busy}
                />
              </label>
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" className={button} disabled={busy} onClick={() => open("")}>
                  Cancel
                </button>
                <button className={primary} disabled={busy}>
                  <LockKeyhole size={15} /> {busy ? "Checking…" : "Unlock"}
                </button>
              </div>
            </form>
          ) : mode === "Import Excel" || mode === "Import CSV" ? (
            <ImportForm
              mode={mode}
              run={run}
              save={(items) => save(items)}
              busy={busy}
            />
          ) : mode === "New work" || mode === "Edit work" ? (
            <WorkEditor
              work={selected}
              works={tasks || []}
              filters={view === "Trash" ? allWorks : filters}
              busy={busy}
              save={(items) => save(items, selected)}
            />
          ) : (
            selected && (
              <>
                <Details work={selected} />
                {mode === "Work details" ? (
                  <button
                    className={primary + " mt-5"}
                    disabled={busy}
                    onClick={() =>
                      open(
                        selected.deleted_at ? "Restore work" : "Edit work",
                        selected,
                      )
                    }
                  >
                    {selected.deleted_at ? "Restore work" : "Edit work"}
                  </button>
                ) : (
                  <>
                    <p className="my-4 text-sm">
                      {selected.deleted_at
                        ? "Restore this work and its feedback to the register?"
                        : "Move this work to Trash? You can restore it with all its feedback."}
                    </p>
                    <div className="flex justify-end gap-2">
                      <button
                        className={button}
                        disabled={busy}
                        onClick={() => open("")}
                      >
                        Cancel
                      </button>
                      <button
                        className={primary}
                        disabled={busy}
                        onClick={() => changeVisibility(selected)}
                      >
                        {selected.deleted_at ? "Restore" : "Move to Trash"}
                      </button>
                    </div>
                  </>
                )}
              </>
            )
          )}
        </dialog>
      )}
    </>
  );
}
