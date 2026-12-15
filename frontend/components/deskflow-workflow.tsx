"use client";

import {Check, RefreshCw} from "lucide-react";

export type LibraryStatus={workbook_rows:number;auction_records:number;catalogues_saved:number;outcomes_pending?:number;outcomes_due?:number;coverage:{from_date:string;through:string|null;complete:boolean};proposals:Record<string,number>;policy_version:string};
export type WorkflowAction="collect"|"history"|"sync-workbooks"|"save-reviewed"|"cancel";
const dateText=(value:string)=>value.slice(0,10).split("-").reverse().join("-");
const secondary="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-50";

export type DeskflowUpdate={
  stage:string; completed:string[]; lot_count:number|null; started_at?:string;
  outcome?:"complete"|"error"|"stopped"; detail?:string; files_saved?:number; calculated?:number; pending?:number; archive_rows?:number;
};
type UpdateStatus={phase:string; message:string; error?:string; busy?:boolean};
const updateSteps = [
  ["workbooks", "Read Excel history"], ["scheduled", "Read scheduled lots"],
  ["history", "Refresh auction results"], ["contracts", "Check contracts"],
  ["excel", "Verify and save Excel"], ["archive", "Sync website archive"],
];

export function DeskflowUpdater({workflow, progress, archive, working, queued, start}: {
  workflow?:DeskflowUpdate; progress?:UpdateStatus; archive?:UpdateStatus; working:boolean; queued:boolean; start:()=>void;
}) {
  const activeWorkflow=queued?undefined:workflow;
  const outcome=activeWorkflow?.outcome||(!queued&&activeWorkflow?
    archive?.phase==="error"||progress?.phase==="error"?"error":
    archive?.phase==="stopped"||progress?.phase==="stopped"?"stopped":
    activeWorkflow.stage==="done"&&!archive?.busy&&archive?.phase==="complete"?"complete":undefined:undefined);
  const complete=outcome==="complete";
  const noLots=complete&&activeWorkflow?.lot_count===0;
  const failed=outcome==="error";
  const stopped=outcome==="stopped";
  const resumable=!queued&&(failed||stopped||["error","stopped","interrupted"].includes(progress?.phase||"")||["error","stopped"].includes(archive?.phase||""));
  const running=Boolean(progress?.busy&&activeWorkflow&&!outcome);
  const currentStage=activeWorkflow?.stage==="done"&&running?"archive":activeWorkflow?.stage;
  const steps=noLots?updateSteps.slice(0,2):updateSteps;
  const finished=steps.filter(([key])=>activeWorkflow?.completed.includes(key)||(key==="archive"&&complete)).length;
  const percent=Math.floor(100*finished/steps.length);
  const message=queued?"Waiting for the Windows companion to pick up the request.":
    activeWorkflow?.detail?activeWorkflow.detail:failed?archive?.error||progress?.error:
    complete||stopped||currentStage==="archive"?archive?.message:progress?.message;

  return <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-emerald-700 text-white"><RefreshCw aria-hidden="true" size={19}/></span>
        <div><h2 className="font-bold text-slate-900">Deskflow updater</h2>
          <p className="mt-0.5 text-sm text-slate-600">Refresh IREPS lot details, outcomes and contracts, then check the Excel proposals.</p></div>
      </div>
      <button disabled={working||archive?.busy||queued} onClick={start} className="rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
        {queued?"Update queued…":running?"Update in progress…":archive?.busy?"Checking archive…":resumable?"Resume update":"Update Deskflow"}
      </button>
    </div>
    {resumable&&!working&&!archive?.busy&&<p className="mt-2 text-sm text-slate-600">Resume uses saved catalogue history and rechecks current lots and recent decisions. Sign in to IREPS first if your session expired.</p>}
    {(queued||activeWorkflow)&&<div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm font-semibold">
        <p>{queued?"Update queued":complete?"Update complete":failed?"Update needs attention":stopped?"Update stopped":"Update progress"}</p>
        <p className="tabular-nums text-slate-600">{finished} of {steps.length} steps · {percent}%</p>
      </div>
      <div role="progressbar" aria-label="Deskflow update steps completed" aria-valuenow={percent}
        aria-valuemin={0} aria-valuemax={100} className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-200">
        <div style={{width:`${percent}%`}} className={`h-full rounded-full transition-[width] motion-reduce:transition-none ${failed?"bg-red-600":stopped?"bg-amber-600":complete?"bg-emerald-600":"bg-indigo-600"}`}/>
      </div>
      <ol aria-label="Deskflow update stages" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {steps.map(([key,label])=>{
        const done=activeWorkflow?.completed.includes(key)||(key==="archive"&&complete);
        const active=currentStage===key&&running&&!done;
        return <li key={key} aria-current={active?"step":undefined} className={`flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold ${done?"bg-emerald-50 text-emerald-800":active?"bg-blue-50 text-blue-900":"bg-slate-50 text-slate-600"}`}>
          {done&&<Check aria-hidden="true" size={14}/>}<span>{label}{done&&<span className="sr-only">, completed</span>}</span>
        </li>;
      })}
      </ol>
      {message&&<p role={failed?"alert":"status"} className={`mt-2 text-sm ${failed?"text-red-800":"text-slate-700"}`}>{message}</p>}
      {activeWorkflow&&<ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
        {activeWorkflow.lot_count!=null&&<li>{activeWorkflow.lot_count} upcoming lots pending RP</li>}
        {activeWorkflow.calculated!=null&&<li>{activeWorkflow.calculated} calculated</li>}
        {activeWorkflow.pending!=null&&<li>{activeWorkflow.pending} need evidence or review</li>}
        {activeWorkflow.files_saved!=null&&<li>{activeWorkflow.files_saved} Excel files saved</li>}
        {activeWorkflow.archive_rows!=null&&<li>{activeWorkflow.archive_rows.toLocaleString("en-IN")} archive rows</li>}
      </ul>}
    </div>}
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
