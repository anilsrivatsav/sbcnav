import {
  ChevronRight,
  Folders,
  UsersRound,
  ChartNoAxesColumn,
} from "lucide-react";
import { groupWorks, measures, type Work, type Filters } from "./register";
import styles from "./register.module.css";

type SummaryProps = {
  works: Work[];
  show: (filters: Partial<Filters>) => void;
};

function Breakdown({
  works,
  show,
  by,
}: SummaryProps & { by: "category" | "owner" }) {
  const groups = groupWorks(works, by);
  const bySubject = by === "category";
  const label = bySubject ? "Subject" : "Officer";
  const Icon = bySubject ? Folders : UsersRound;
  return (
    <section className={"soft-surface border " + styles.panel}>
      <h2>
        <Icon size={19} /> By {label.toLowerCase()}{" "}
        <span>{groups.filter(([key]) => key).length}</span>
      </h2>
      <table className={styles.summary} aria-label={label + " summary"}>
        <thead>
          <tr>
            <th scope="col">{label}</th>
            <th scope="col">{bySubject ? "Officer" : "Subjects"}</th>
            <th scope="col">Total</th>
          </tr>
        </thead>
        <tbody>
          {groups.map(([key, rows]) => {
            const related = new Set(
              rows.map((w) => (bySubject ? w.owner : w.category)),
            );
            related.delete("");
            const name = key || "No subject";
            return (
              <tr key={key}>
                <th scope="row">
                  <button
                    className="focus-ring"
                    onClick={() =>
                      show(bySubject ? { subject: key } : { officer: key })
                    }
                    aria-label={name + " · " + rows.length + " works"}
                  >
                    {name}
                  </button>
                </th>
                <td>{bySubject ? [...related].join(", ") : related.size}</td>
                <td>
                  <div className={styles.amount}>
                    <span className={styles.track} aria-hidden>
                      <span
                        style={{
                          width:
                            (rows.length / groups[0][1].length) * 100 + "%",
                        }}
                      />
                    </span>
                    <strong>{rows.length}</strong>
                    <ChevronRight aria-hidden size={15} />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={2}>
              <button className="focus-ring" onClick={() => show({})}>
                Total works
              </button>
            </th>
            <td>
              <div className={styles.amount}>
                {works.length}
                <ChevronRight aria-hidden size={15} />
              </div>
            </td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

export function Summary({ works, show }: SummaryProps) {
  return (
    <div className={styles.summaries}>
      <Breakdown works={works} show={show} by="category" />
      <div className="grid content-start gap-5">
        <Breakdown works={works} show={show} by="owner" />
        <section className={"soft-surface border " + styles.panel}>
          <h2>
            <ChartNoAxesColumn size={19} /> Feedback &amp; progress
          </h2>
          {(Object.keys(measures) as (keyof typeof measures)[]).map(
            (measure) => (
              <button
                key={measure}
                className={"focus-ring " + styles.metric}
                onClick={() => show({ measure })}
              >
                {measure}
                <strong className="ml-auto">
                  {works.filter(measures[measure]).length}
                </strong>
                <ChevronRight aria-hidden size={15} />
              </button>
            ),
          )}
        </section>
      </div>
    </div>
  );
}
