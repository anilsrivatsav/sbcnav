import { useState } from "react";
import {
  draft,
  empty,
  statuses,
  type Work,
  type Entry,
  type Filters,
} from "./register";
import { categories, officers } from "./workbook";
import { Notes } from "./WorkTable";
import { input, primary } from "./controls";

export function WorkEditor({
  work,
  works,
  filters,
  busy,
  save,
}: {
  work?: Work;
  works: Work[];
  filters: Filters;
  busy: boolean;
  save: (items: Entry[]) => void;
}) {
  const [entry, update] = useState(() =>
    work
      ? draft(work)
      : { ...empty, owner: filters.officer, category: filters.subject || "" },
  );
  const fields = [
    ["category", "Subject", categories],
    ["section", "Section", []],
    ["owner", "Officer", officers],
  ] as const;
  return (
    <form
      className="grid gap-4 text-sm font-semibold"
      onSubmit={(e) => {
        e.preventDefault();
        save([entry]);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map(([field, label, defaults]) => (
          <label
            key={field}
            className={field === "category" ? "sm:col-span-2" : ""}
          >
            {label}
            <input
              className={input}
              required={field === "owner"}
              maxLength={150}
              list={field}
              value={entry[field]}
              onChange={(e) => update({ ...entry, [field]: e.target.value })}
            />
            <datalist id={field}>
              {Array.from(new Set([...defaults, ...works.map((w) => w[field])]))
                .filter(Boolean)
                .map((value) => (
                  <option value={value} key={value} />
                ))}
            </datalist>
          </label>
        ))}
      </div>
      <div>
        <label>
          Work description
          <textarea
            className={input}
            required
            maxLength={2000}
            rows={3}
            value={entry.task}
            onChange={(e) => update({ ...entry, task: e.target.value })}
          />
        </label>
        <Notes
          feedback={entry.feedback}
          due={entry.due}
          status={entry.status}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label>
          TDC
          <input
            type="date"
            className={input}
            value={entry.due}
            onChange={(e) => update({ ...entry, due: e.target.value })}
          />
        </label>
        <label>
          Status
          <select
            className={input}
            value={entry.status}
            onChange={(e) => update({ ...entry, status: e.target.value })}
          >
            {statuses.map((s) => (
              <option key={s} value={s}>
                {s === "Assigned" ? "No update" : s}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Feedback
        <textarea
          className={input}
          maxLength={4000}
          placeholder="Write a new note…"
          rows={3}
          value={entry.feedback}
          onChange={(e) => update({ ...entry, feedback: e.target.value })}
        />
      </label>
      <button
        className={primary}
        disabled={busy || !entry.task.trim() || !entry.owner.trim()}
      >
        {work ? "Save changes" : "Create work"}
      </button>
    </form>
  );
}

export function Details({ work }: { work: Work }) {
  return (
    <div className="text-sm leading-relaxed">
      <dl className="mb-5 flex flex-wrap gap-x-6 gap-y-3">
        {Object.entries({
          Subject: work.category || "No subject",
          Section: work.section || "—",
          Officer: work.owner,
          "Sl. No.": work.serial,
          "Excel row": work.source_row,
        }).map(
          ([key, value]) =>
            value && (
              <div key={key}>
                <dt className="text-xs text-muted">{key}</dt>
                <dd className="font-semibold">{value}</dd>
              </div>
            ),
        )}
      </dl>
      <p className="whitespace-pre-wrap font-medium">{work.task}</p>
      <Notes work={work} due={work.due} status={work.status} />
    </div>
  );
}
