import { useState } from "react";
import {
  CalendarDays,
  Eye,
  MessageSquarePlus,
  Pencil,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  displayDate,
  feedbackDate,
  feedbackTime,
  feedbackByDate,
  feedbackHistory,
  feedbackPreview,
  targetLabels,
  groupWorks,
  type Feedback,
  type Work,
} from "./register";
import { input, button, primary } from "./controls";
import styles from "./register.module.css";

function FeedbackText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const preview = feedbackPreview(text);
  return (
    <p>
      {expanded ? text : preview}
      {preview !== text && (
        <button
          type="button"
          className="focus-ring ml-1 font-semibold text-accentStrong"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show less" : "Read more"}
        </button>
      )}
    </p>
  );
}

function DatedFeedback({
  day,
  events,
}: {
  day: string;
  events: Work["history"];
}) {
  return (
    <div className={styles.note}>
      <div className="flex flex-wrap items-center gap-2">
        <strong className={styles.feedback}>Feedback</strong>
        <span className={styles.dateChip}>
          <CalendarDays size={13} />
          {day}
        </span>
      </div>
      {events.map((event, i) => (
        <div className={styles.comment} key={i}>
          <time dateTime={event.at}>{feedbackTime(event.at)}</time>
          <FeedbackText
            text={(event.author ? event.author + " · " : "") + event.feedback}
          />
        </div>
      ))}
    </div>
  );
}

function SavedNotes({ work, writing }: { work: Work; writing: boolean }) {
  const [showPrevious, setShowPrevious] = useState(false);
  const events = feedbackHistory(work);
  const latest = writing ? undefined : events[0];
  const previous = writing ? events : events.slice(1);
  return (
    <>
      {latest && (
        <DatedFeedback day={displayDate(latest.at)} events={[latest]} />
      )}
      {previous.length > 0 && (
        <>
          <button
            type="button"
            className="focus-ring mt-2 text-xs font-semibold text-accentStrong"
            aria-expanded={showPrevious}
            onClick={() => setShowPrevious(!showPrevious)}
          >
            {showPrevious ? "Hide previous feedback" : "Previous feedback"} (
            {previous.length})
          </button>
          {showPrevious &&
            feedbackByDate(previous).map(([day, items]) => (
              <DatedFeedback day={day} key={day} events={items} />
            ))}
        </>
      )}
    </>
  );
}

export function Notes({
  work,
  feedback,
  due,
  status,
}: {
  work?: Work;
  feedback?: string;
  due?: string | null;
  status?: string;
}) {
  const targets = targetLabels(work?.task ?? "", due);
  return (
    <>
      {(targets.length > 0 || (status && status !== "Assigned")) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {targets.map((label) => (
            <span className={styles.tdc} key={label}>
              <CalendarDays size={13} /> TDC ·{" "}
              {due ? <time dateTime={due}>{label}</time> : label}
            </span>
          ))}
          {status && status !== "Assigned" && (
            <span className={styles.progress}>{status}</span>
          )}
        </div>
      )}
      {feedback?.trim() && (
        <div className={styles.note}>
          <div className="flex flex-wrap items-center gap-2">
            <strong className={styles.feedback}>Feedback</strong>
            <span className={styles.dateChip}>
              <CalendarDays size={13} />
              {displayDate(new Date().toISOString())}
            </span>{" "}
            Draft
          </div>
          <p>{feedback}</p>
        </div>
      )}
      {work && (
        <SavedNotes
          key={String(work.version) + (feedback?.trim() ? "-draft" : "")}
          work={work}
          writing={!!feedback?.trim()}
        />
      )}
    </>
  );
}

export type WorkAction =
  "Work details" | "Edit work" | "Delete work" | "Restore work";
type TableProps = {
  works: Work[];
  open: (action: WorkAction, work: Work) => void;
  busy: boolean;
  saveFeedback: (work: Work, entry: Feedback) => Promise<boolean>;
};

function WorkRow({
  work,
  open,
  busy,
  saveFeedback,
}: Omit<TableProps, "works"> & { work: Work }) {
  const [entry, setEntry] = useState<Feedback | null>(null);
  const name = work.source_row ? "Excel row " + work.source_row : work.task;
  return (
    <tr className={styles.assignment}>
      <td>{work.serial || "—"}</td>
      <td>
        <button
          type="button"
          className="focus-ring w-full whitespace-pre-line rounded text-left hover:text-accentStrong"
          onClick={() => open("Work details", work)}
        >
          {work.task}
        </button>
        <Notes
          work={work}
          feedback={entry?.feedback}
          due={entry?.due ?? work.due}
          status={work.status}
        />
        {entry && (
          <form
            className="mt-3 grid gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await saveFeedback(work, entry)) setEntry(null);
            }}
          >
            <textarea
              autoFocus
              className={input}
              rows={3}
              aria-label="Feedback"
              placeholder="Write feedback…"
              maxLength={4000}
              required
              disabled={busy}
              value={entry.feedback}
              onChange={(e) => setEntry({ ...entry, feedback: e.target.value })}
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <label className={styles.dueField}>
                <span>TDC</span>
                <input
                  className={input}
                  type="date"
                  disabled={busy}
                  value={entry.due ?? work.due ?? ""}
                  onChange={(e) => setEntry({ ...entry, due: e.target.value })}
                />
              </label>
              <button
                type="button"
                disabled={busy}
                className={button}
                onClick={() => setEntry(null)}
              >
                Cancel
              </button>
              <button
                className={primary}
                disabled={busy || !entry.feedback.trim()}
              >
                Save
              </button>
            </div>
          </form>
        )}
        {work.deleted_at && (
          <p className="mt-2 text-xs text-muted">
            Deleted {feedbackDate(work.deleted_at)}
          </p>
        )}
      </td>
      <td>
        <div className={styles.actions}>
          {!work.deleted_at && (
            <button
              className="focus-ring"
              aria-label={"Add feedback for " + name}
              title="Add feedback"
              aria-expanded={!!entry}
              disabled={busy}
              onClick={() => setEntry(entry || { feedback: "" })}
            >
              <MessageSquarePlus size={17} />
            </button>
          )}
          <button
            className="focus-ring"
            aria-label={"View " + name}
            title="View details and history"
            disabled={busy}
            onClick={() => open("Work details", work)}
          >
            <Eye size={16} />
          </button>
          {work.deleted_at ? (
            <button
              className="focus-ring"
              aria-label={"Restore " + name}
              title="Restore work"
              disabled={busy}
              onClick={() => open("Restore work", work)}
            >
              <RotateCcw size={16} /> Restore
            </button>
          ) : (
            <>
              <button
                className="focus-ring"
                aria-label={"Edit " + name}
                title="Edit work"
                disabled={busy || !!entry}
                onClick={() => open("Edit work", work)}
              >
                <Pencil size={15} />
              </button>
              <button
                className="focus-ring"
                aria-label={"Delete " + name}
                title="Delete work"
                disabled={busy || !!entry}
                onClick={() => open("Delete work", work)}
              >
                <Trash2 size={15} />
              </button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

export function WorkTable({ works, ...props }: TableProps) {
  return (
    <table className={styles.works} aria-label="Work allocations">
      <thead>
        <tr>
          <th scope="col">Sl. No.</th>
          <th scope="col">Work description</th>
          <th scope="col">Actions</th>
        </tr>
      </thead>
      {groupWorks(works, "category", "register").map(([subject, rows]) => (
        <tbody key={subject}>
          <tr className={styles.subject}>
            <th scope="rowgroup" colSpan={3}>
              <div>
                {subject || "No subject"}
                <span>
                  {rows.length} {rows.length === 1 ? "work" : "works"}
                </span>
              </div>
            </th>
          </tr>
          {rows.map((work) => (
            <WorkRow key={work.id} work={work} {...props} />
          ))}
        </tbody>
      ))}
    </table>
  );
}
