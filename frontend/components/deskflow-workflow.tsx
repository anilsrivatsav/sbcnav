"use client";

import {Check, RefreshCw} from "lucide-react";

export type LibraryStatus={workbook_rows:number;auction_records:number;catalogues_saved:number;outcomes_pending?:number;outcomes_due?:number;coverage:{from_date:string;through:string|null;complete:boolean};proposals:Record<string,number>;policy_version:string};
export type WorkflowAction="collect"|"history"|"sync-workbooks"|"save-reviewed"|"cancel";
const dateText=(value:string)=>value.slice(0,10).split("-").reverse().join("-");
const secondary="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-50";

export type DeskflowUpdate={stage:string;completed:string[];lot_count:number|null};
const updateSteps = [
  ["workbooks", "Read Excel history"], ["scheduled", "Read scheduled lots"],
  ["history", "Refresh auction results"], ["contracts", "Check contracts"], ["excel", "Verify and save Excel"],
];

export function DeskflowUpdater({workflow, working, archiveBusy, queued, start}: {
  workflow?: DeskflowUpdate; working:boolean; archiveBusy:boolean; queued:boolean; start:()=>void;
}) {
  return <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-emerald-700 text-white"><RefreshCw aria-hidden="true" size={19}/></span>
        <div><h2 className="font-bold text-slate-900">Deskflow updater</h2>
          <p className="mt-0.5 text-sm text-slate-600">Refresh IREPS lot details, outcomes and contracts, then check the Excel proposals.</p></div>
      </div>
      <button disabled={working||archiveBusy||queued} onClick={start} className="rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
        {queued?"Waiting for updater…":archiveBusy?"Update in progress…":"Update Deskflow"}
      </button>
    </div>
    {workflow&&<ol aria-label="Deskflow update stages" className="mt-4 grid gap-2 border-t border-slate-200 pt-4 sm:grid-cols-5">
      {updateSteps.map(([key,label])=>{
        const done=workflow.completed.includes(key);
        const active=workflow.stage===key&&archiveBusy;
        return <li key={key} aria-current={active?"step":undefined} className={`flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold ${done?"bg-emerald-50 text-emerald-800":active?"bg-blue-50 text-blue-900":"bg-slate-50 text-slate-600"}`}>
          {done&&<Check aria-hidden="true" size={14}/>}<span>{label}{done&&<span className="sr-only">, completed</span>}</span>
        </li>;
      })}
    </ol>}
    {workflow?.lot_count!=null&&<p className="mt-3 text-sm text-slate-600">{workflow.lot_count} upcoming SBC lots pending reserve price were found.</p>}
  </section>;
}

export function DeskflowWorkflow({library,working,collecting,archiveBusy,reviewed,command,updateDesktop,filter,setFilter}:{library?:LibraryStatus;working:boolean;collecting:boolean;archiveBusy:boolean;reviewed:number;command:(action:WorkflowAction)=>void;updateDesktop:()=>void;filter:string;setFilter:(value:string)=>void}){
  return <>
    <section className="rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="font-semibold">Review and save</h2>
      <p className="mt-1 text-sm text-slate-600">Save reviewed proposals and their justifications to Excel and SBC NAV.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button disabled={working||archiveBusy||!reviewed} onClick={()=>command("save-reviewed")} className="rounded-lg border border-emerald-700 px-3 py-2 text-sm font-medium text-emerald-800 disabled:opacity-50">Save reviewed proposals ({reviewed})</button>
        {collecting&&<button onClick={()=>command("cancel")} className={secondary}>Stop after saved progress</button>}
      </div>
    </section>
    {library&&<section aria-label="Historical database coverage" className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="grid gap-3 text-sm sm:grid-cols-3">{[["Local workbook rows",library.workbook_rows],["Stored EA outcomes",library.auction_records],["Completed catalogue checkpoints",library.catalogues_saved]].map(([label,value])=><div key={label}><p className="text-slate-500">{label}</p><p className="mt-1 text-lg font-semibold tabular-nums">{Number(value).toLocaleString("en-IN")}</p></div>)}</div>
      <p className={`mt-3 text-sm ${library.coverage.complete?"text-emerald-800":"text-amber-800"}`}>{library.coverage.complete?`Historical outcome coverage verified from ${dateText(library.coverage.from_date)} through ${dateText(library.coverage.through!)}. Future runs refresh new and recent results.`:`Initial outcome backfill is incomplete. Completed catalogues are retained. Coverage starts ${dateText(library.coverage.from_date)}.`}</p>
      {library.outcomes_pending!==undefined&&<p className="mt-2 text-sm text-slate-600">{library.outcomes_pending} lots awaiting an outcome; {library.outcomes_due||0} eligible for checking after their auction date. Delayed decisions stay on the follow-up list.</p>}
      <p className="mt-1 text-xs text-slate-500">Unavailable bid rates, awardees and contract evidence remain flagged for review. No RP is submitted on IREPS.</p>
    </section>}
    <details className="rounded-lg border border-slate-200 bg-white p-4"><summary className="cursor-pointer text-sm font-medium">Collection and desktop options</summary><div className="mt-3 flex flex-wrap gap-2"><button disabled={working} onClick={()=>command("collect")} className={secondary}>Collect pending lots only</button><button disabled={working} onClick={()=>command("history")} className={secondary}>Build / resume EA outcomes history</button><button disabled={working} onClick={updateDesktop} className={secondary}>Update desktop app</button></div></details>
    <label className="block text-sm">Review status<select value={filter} onChange={e=>setFilter(e.target.value)} className="ml-2 rounded border border-slate-300 bg-white px-2 py-1"><option value="all">All current lots</option><option value="needs_evidence">Needs evidence</option><option value="ready_for_review">Ready for review</option><option value="reviewed">Reviewed, awaiting save</option><option value="saved">Saved</option></select></label>
  </>;
}
