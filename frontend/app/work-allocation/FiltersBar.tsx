import { allWorks, measures, type Work, type Filters } from "./register";
import { input } from "./controls";
import styles from "./register.module.css";

export function FiltersBar({
  works,
  count,
  filters,
  setFilters,
}: {
  works: Work[];
  count: number;
  filters: Filters;
  setFilters: (filters: Filters) => void;
}) {
  // An empty subject is a distinct group. Keep it separate from the all-subjects filter.
  const subjects = Array.from(
    new Set([
      ...works.map((w) => w.category),
      ...(filters.subject === null ? [] : [filters.subject]),
    ]),
  ).sort();
  const owners = Array.from(
    new Set([...works.map((w) => w.owner), filters.officer]),
  )
    .filter(Boolean)
    .sort();
  return (
    <div className="p-4">
      <div className={styles.filters}>
        <label>
          Subject
          <select
            className={input}
            value={
              filters.subject === null ? "" : subjects.indexOf(filters.subject)
            }
            onChange={(e) =>
              setFilters({
                ...filters,
                subject:
                  e.target.value === ""
                    ? null
                    : subjects[Number(e.target.value)],
              })
            }
          >
            <option value="">All subjects</option>
            {subjects.map((s, i) => (
              <option key={s} value={i}>
                {s || "No subject"}
              </option>
            ))}
          </select>
        </label>
        <label>
          Officer
          <select
            className={input}
            value={filters.officer}
            onChange={(e) =>
              setFilters({ ...filters, officer: e.target.value })
            }
          >
            <option value="">All officers</option>
            {owners.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          Progress
          <select
            className={input}
            value={filters.measure}
            onChange={(e) =>
              setFilters({
                ...filters,
                measure: e.target.value as Filters["measure"],
              })
            }
          >
            <option value="">All works</option>
            {Object.keys(measures).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          Search
          <input
            type="search"
            className={input}
            placeholder="Description, section or feedback"
            value={filters.query}
            onChange={(e) => setFilters({ ...filters, query: e.target.value })}
          />
        </label>
      </div>
      <div className="mt-3 flex items-center gap-4 text-sm">
        <span aria-live="polite">
          <strong>{count}</strong> of {works.length} works
        </span>
        <button
          className="focus-ring font-semibold text-accentStrong"
          onClick={() => setFilters(allWorks)}
        >
          Clear filters
        </button>
      </div>
    </div>
  );
}
