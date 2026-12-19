export const statuses = ["Assigned", "In progress", "Completed"];

export type Feedback = { feedback: string; due?: string };

export type Entry = {
  category: string;
  section: string;
  assigned: string;
  serial: string;
  source_row: number | null;
  task: string;
  owner: string;
  due: string;
  status: string;
  feedback: string;
};
export type Work = Omit<Entry, "feedback" | "due" | "assigned" | "section"> & {
  section?: string;
  assigned: string | null;
  due: string | null;
  id: number;
  version: number;
  deleted_at?: string;
  history: { feedback: string; at: string; author: string }[];
};

export const empty: Entry = {
  category: "",
  section: "",
  assigned: "",
  serial: "",
  source_row: null,
  task: "",
  owner: "",
  due: "",
  status: "Assigned",
  feedback: "",
};

export function draft(work: Work): Entry {
  return {
    ...empty,
    category: work.category || "",
    section: work.section || "",
    assigned: work.assigned || "",
    serial: work.serial || "",
    source_row: work.source_row,
    task: work.task,
    owner: work.owner,
    due: work.due || "",
    status: work.status,
  };
}

export function feedbackHistory(work: Work) {
  return work.history.filter((h) => h.feedback?.trim()).reverse();
}

export function feedbackByDate(events: Work["history"]) {
  const days = new Map<string, Work["history"]>();
  for (const event of events) {
    const day = displayDate(event.at);
    if (!days.has(day)) days.set(day, []);
    days.get(day)!.push(event);
  }
  return [...days.entries()];
}

export function feedbackPreview(text: string) {
  const firstLines = text.split("\n", 3).join("\n");
  const preview = [...firstLines].slice(0, 180).join("");
  return preview.length === text.length ? text : preview.trimEnd() + "…";
}

function hasFeedback(work: Work) {
  return work.history.some((h) => !!h.feedback?.trim());
}

// Some Excel descriptions list several targets. Keep them display-only and
// prefer a date explicitly set in the register.
export function targetLabels(task: string, due?: string | null) {
  if (due) return [displayDate(due)];
  const labels = new Set<string>();
  const pattern =
    /\bTDC\b(?:\s+for\s+completion)?\s*[:\-]?\s*(?:(\d{1,2})[./-](\d{1,2})[./-](\d{4})|((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{2}(?:\d{2})?))\b/gi;
  for (const [, day, month, year, partial] of task.matchAll(pattern)) {
    if (partial) {
      labels.add(partial);
      continue;
    }
    const iso = [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
    if (!isNaN(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso)) {
      labels.add(displayDate(iso));
    }
  }
  return [...labels];
}

export const measures = {
  "With feedback": (work: Work) => hasFeedback(work),
  "Awaiting feedback": (work: Work) => !hasFeedback(work),
  "With TDC": (work: Work) => targetLabels(work.task, work.due).length > 0,
  "In progress": (work: Work) => work.status === "In progress",
  Completed: (work: Work) => work.status === "Completed",
};

export type Filters = {
  subject: string | null;
  officer: string;
  measure: keyof typeof measures | "";
  query: string;
};
export const allWorks: Filters = {
  subject: null,
  officer: "",
  measure: "",
  query: "",
};

export function filterWorks(
  works: Work[],
  { subject, officer, measure, query }: Filters,
) {
  const search = query.trim().toLowerCase();
  return works
    .filter(
      (w) =>
        (subject === null || w.category === subject) &&
        (!officer || officer === w.owner) &&
        (!measure || measures[measure](w)) &&
        (!search ||
          [
            w.task,
            w.category,
            w.owner,
            w.serial,
            w.due,
            ...w.history.map((h) => h.feedback),
          ]
            .join(" ")
            .toLowerCase()
            .includes(search)),
    )
    .sort(
      (a, b) =>
        Number(a.source_row != null) - Number(b.source_row != null) ||
        (b.assigned || "").localeCompare(a.assigned || "") ||
        (a.source_row ?? Infinity) - (b.source_row ?? Infinity),
    );
}

export function groupWorks(
  works: Work[],
  field: "category" | "owner",
  order: "total" | "register" = "total",
) {
  const groups = new Map<string, Work[]>();
  for (const work of works) {
    const key = work[field];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(work);
  }
  const entries = [...groups.entries()];
  if (order === "register") return entries;
  return entries.sort(
    ([a, left], [b, right]) => right.length - left.length || a.localeCompare(b),
  );
}

const date = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});
const time = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});
export function displayDate(value: string) {
  return date.format(new Date(value));
}
export function feedbackTime(value: string) {
  return time.format(new Date(value)) + " IST";
}
export function feedbackDate(value: string) {
  return displayDate(value) + " · " + feedbackTime(value);
}
