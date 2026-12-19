import assert from "node:assert/strict";
import { test } from "node:test";
import {
  feedbackByDate,
  feedbackHistory,
  feedbackPreview,
  targetLabels,
  measures,
  allWorks,
  filterWorks,
  groupWorks,
  draft,
  empty,
} from "./register.ts";

const row = {
  ...empty,
  task: "Inspection",
  category: "Freight",
  owner: "DCM",
  history: [
    { at: "2026-12-18T18:29:00Z", feedback: "Morning record" },
    { at: "2026-12-18T18:30:00Z", feedback: "After midnight" },
    { at: "2026-12-19T03:00:00Z", feedback: "Later record" },
    { at: "2026-12-19T04:00:00Z", feedback: "  " },
  ],
};
const other = { ...row, category: "", owner: "DRM", history: [] };
test("Excel TDCs are distinct, explicit and superseded by a saved date", () => {
  const task =
    "LOA 31-01-2026. TDC : 31.12.2026. TDC: 31-12-2026. TDC: 31-03.2027. TDC: 31-02-2027. TDC for completion - Dec 26.";
  assert.deepEqual(targetLabels(task), ["31 Dec 2026", "31 Mar 2027", "Dec 26"]);
  assert.deepEqual(targetLabels(task, "2026-12-20"), ["20 Dec 2026"]);
  assert.equal(measures["With TDC"]({ ...row, task }), true);
  assert.equal(measures["With TDC"](other), false);
});
test("new work is visible first and imported rows retain workbook order", () => {
  const last = { ...row, assigned: "2026-12-01", source_row: 9 };
  const first = { ...last, source_row: 3 };
  assert.deepEqual(filterWorks([last, row, first], allWorks), [row, first, last]);
});
test("latest feedback skips empty updates, previous notes group by Indian date", () => {
  const [latest, ...previous] = feedbackHistory(row);
  assert.equal(latest.feedback, "Later record");
  const days = feedbackByDate(previous);
  assert.deepEqual(
    days.map(([day, items]) => [day, items.map((h) => h.feedback)]),
    [
      ["19 Dec 2026", ["After midnight"]],
      ["18 Dec 2026", ["Morning record"]],
    ],
  );
  assert.equal(row.history[0].feedback, "Morning record");
  assert.deepEqual(feedbackHistory(other), []);
});
test("short feedback stays intact and long text or many lines get a preview", () => {
  assert.equal(feedbackPreview("Short note"), "Short note");
  assert.equal(feedbackPreview("a\nb\nc\nd"), "a\nb\nc…");
  assert.equal(feedbackPreview("A".repeat(200)), "A".repeat(180) + "…");
});
test("no subject is selectable and both summaries include every work", () => {
  const rows = [row, other, row];
  for (const field of ["owner", "category"]) {
    const groups = groupWorks(rows, field);
    assert.deepEqual(
      groups.map(([, items]) => items.length),
      [2, 1],
    );
    for (const [value, items] of groups) {
      const matched = filterWorks(rows, {
        ...allWorks,
        [field === "owner" ? "officer" : "subject"]: value,
      });
      assert.deepEqual(matched, items);
    }
  }
});
test("subject headings follow register order and combine officers without losing rows", () => {
  const another = { ...row, owner: "ACM", task: "Follow up" };
  const works = [other, row, another];
  assert.deepEqual(groupWorks(works, "category", "register"), [
    ["", [other]],
    ["Freight", [row, another]],
  ]);
  assert.equal(groupWorks(works, "category")[0][0], "Freight");
});
test("hidden section values do not produce search matches", () => {
  const work = { ...row, section: "Commercial" };
  assert.deepEqual(filterWorks([work], { ...allWorks, query: "Commercial" }), []);
});
test("search includes older feedback and combines with both filters", () => {
  const filters = {
    ...allWorks,
    query: "Morning",
    subject: "Freight",
    officer: "DCM",
    measure: "With feedback",
  };
  assert.deepEqual(filterWorks([row, other], filters), [row]);
  assert.deepEqual(
    filterWorks([row, other], { ...filters, officer: "DRM" }),
    [],
  );
  assert.deepEqual(
    filterWorks([row, other], { ...allWorks, measure: "Awaiting feedback" }),
    [other],
  );
  assert.deepEqual(
    filterWorks([row, other], { ...allWorks, measure: "With TDC" }),
    [],
  );
});
test("editing starts with a clean note while preserving workbook identity and TDC", () => {
  const source = {
    ...row,
    assigned: "2026-10-02",
    source_row: 23,
    section: "Commercial",
    due: "2027-01-12",
  };
  const next = draft(source);
  assert.equal(next.feedback, "");
  assert.equal(next.source_row, 23);
  assert.equal(next.assigned, source.assigned);
  assert.equal(next.section, source.section);
  assert.equal(next.due, source.due);
});
