"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {RefreshCw,Pause,Play,CheckCircle2,Download,ReceiptText,ShieldCheck,Activity,CalendarClock,MonitorDown,ChevronDown} from "lucide-react";
import {fetchJson} from "../lib/api";
import {Button} from "./ui";
import {McdoDeadlines,type Deadlines} from "./mcdo-deadlines";
import {McdoMonthly} from "./mcdo-monthly";
import {mcdoCard,McdoIcon,McdoMetric,McdoWorkspace} from "./mcdo-cards";

type Run={run_id:string;state:string;mode?:string;summary?:Record<string,number>;result?:Record<string,unknown>;warnings?:string[];overdue?:unknown[][];error?:string};
type ScanProgress={stage:string;done:number;total:number;eta_seconds:number|null};
type MersStatus={busy:boolean;phase?:string;message?:string;error?:string;run?:Run};
type Status={configured:boolean;busy:boolean;phase:string;message:string;error?:string;start?:string;end?:string;run?:Run;logs:string[];installer_available?:boolean;inventory_retry?:boolean;adaptive_retry?:boolean;scan_progress?:ScanProgress|null;mers?:MersStatus};
type Summary={last_verified_check?:{through:string|null;verified_at:string;new_invoices:number}|null;report_update?:{period:string;status:string;workbook?:{id:string;filename:string};pending?:string[];issues?:string[]}|null;deadlines?:Deadlines;earnings:{latest_receipt_date:string|null;source:{row_count:number}|null}};
const LOCAL="http://127.0.0.1:48722";
const money=(v:number|undefined)=>v===undefined?"—":v.toLocaleString("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2});
const date=(v:string|null|undefined)=>v?new Date(v).toLocaleDateString("en-IN",{timeZone:"Asia/Kolkata"}):"Not yet checked";

function UpdateProgress({status}:{status:Status}) {
  const {phase,run}=status;
  const complete=phase==="complete"&&run?.state==="complete";
  const paused=phase==="paused";
  const stopped=phase==="error"||phase==="interrupted";
  const starting=phase==="connecting"||phase==="login";
  if (!status.busy&&!paused&&!stopped&&!complete) return null;
  if (run?.mode==="sheets_to_oracle") return null;

  const results=starting?undefined:run?.result;
  const milestones=[
    {label:"IREPS read",done:complete||(!starting&&(phase==="applying"||phase==="validating"&&run?.state==="preview_ready"||Boolean(run?.state==="needs_review"||run?.state==="paused")))},
    {label:"Earnings sheet",done:complete||results?.earnings_verified===true},
    {label:"Contract Master",done:complete||results?.master_verified===true},
    {label:"Oracle",done:complete},
  ];
  const finished=milestones.filter(item=>item.done).length;
  const percent=finished*25;
  const currentPage=/^Checked (\d+) \/ (\d+) records in this category\.$/.exec(status.message);
  const scan=phase==="collecting"?status.scan_progress||(currentPage?{
    stage:"Current IREPS results",done:Number(currentPage[1]),total:Number(currentPage[2]),eta_seconds:null,
  }:null):null;
  const tone=stopped?"bg-red-600":paused?"bg-amber-500":complete?"bg-emerald-600":"bg-gradient-to-r from-sky-500 to-indigo-600";
  return <div className="mt-4 rounded-xl border border-line bg-surfaceStrong p-3 sm:p-4">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <span className="text-sm font-bold">{complete?"Update verified":paused?"Update paused":stopped?"Update stopped":"Overall update"}</span>
      <span className="text-xs font-semibold tabular-nums text-muted">{finished} of 4 checks · {percent}%</span>
    </div>
    <div role="progressbar" aria-label="MCDO checks complete" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
      className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
      <div className={`h-full rounded-full transition-[width] motion-reduce:transition-none ${tone}`} style={{width:`${percent}%`}}/>
    </div>
    <ul className="mt-2 grid grid-cols-2 gap-1 text-xs sm:grid-cols-4">
      {milestones.map(item=><li key={item.label} className={item.done?"font-semibold text-emerald-700 dark:text-emerald-300":"text-muted"}>
        {item.done?"✓ ":""}{item.label}<span className="sr-only">{item.done?", complete":", pending"}</span>
      </li>)}
    </ul>
    {scan&&scan.total>0&&<div className="mt-4 rounded-lg border border-line bg-surface p-3">
      <p className="flex flex-wrap justify-between gap-x-3 text-sm"><strong>{scan.stage}</strong><span className="font-bold tabular-nums text-accentStrong">{Math.floor(scan.done/scan.total*100)}%</span></p>
      <progress className="mt-2 block h-2 w-full appearance-none overflow-hidden rounded-full bg-slate-200 [&::-moz-progress-bar]:bg-indigo-600 [&::-webkit-progress-bar]:bg-slate-200 [&::-webkit-progress-value]:bg-gradient-to-r [&::-webkit-progress-value]:from-sky-500 [&::-webkit-progress-value]:to-indigo-600 dark:bg-slate-700 dark:[&::-webkit-progress-bar]:bg-slate-700" aria-label={scan.stage} value={scan.done} max={scan.total}/>
      <p className="mt-2 text-xs tabular-nums text-muted">{scan.done} of {scan.total} checked · {scan.total-scan.done} left</p>
      {scan.done<scan.total&&<p className="mt-1 text-xs text-muted">
        {scan.eta_seconds!==null?`Estimated time left for this step: about ${Math.max(1,Math.ceil(scan.eta_seconds/60))} min`:
          status.scan_progress?"Estimating time for this step…":"IREPS is still loading results. Time left is unavailable."}
      </p>}
    </div>}
    {starting&&<p className="mt-2 text-xs text-muted">{phase==="login"?"Timing starts after IREPS sign-in.":"Timing starts when IREPS checks begin."}</p>}
  </div>;
}

export function Mcdo({onUpdated}:{onUpdated?:()=>void}) {
  const [status,setStatus]=useState<Status|null>(null),[summary,setSummary]=useState<Summary|null>(null);
  const [reachable,setReachable]=useState(false),[checking,setChecking]=useState(true),[sending,setSending]=useState(false);
  const [error,setError]=useState(""),[reportError,setReportError]=useState("");
  const [mersSending,setMersSending]=useState(false),[mersError,setMersError]=useState("");
  const [downloading,setDownloading]=useState(false),[downloadMessage,setDownloadMessage]=useState("");
  const completed=useRef("");
  const mersCompleted=useRef("");
  const onUpdatedRef=useRef(onUpdated);onUpdatedRef.current=onUpdated;
  const refreshReport=useCallback(async()=>{
    try{setSummary(await fetchJson(`${window.location.origin}/api/mcdo`));setReportError("");}
    catch{setReportError("The report could not refresh. Your saved update is retained; try Refresh report.");}
  },[]);
  const check=useCallback(async()=>{
    try{
      const response=await fetch(`${LOCAL}/status`,{cache:"no-store",signal:AbortSignal.timeout(5000)});
      if(!response.ok)throw new Error("Connection unavailable");
      const next:Status=await response.json();setStatus(next);setReachable(true);
      if(next.phase==="complete"&&next.run?.run_id!==completed.current){
        completed.current=next.run?.run_id||"";void refreshReport();onUpdatedRef.current?.();
      }
      if(next.mers?.phase==="complete"&&next.mers.run?.run_id&&next.mers.run.run_id!==mersCompleted.current){
        mersCompleted.current=next.mers.run.run_id;void refreshReport();onUpdatedRef.current?.();
      }
    }catch{setReachable(false);}finally{setChecking(false);}
  },[refreshReport]);
  useEffect(()=>{
    let mounted=true,polling=false;
    const poll=async()=>{if(!mounted||polling)return;polling=true;try{await check();}finally{polling=false;}};
    void poll();void refreshReport();const timer=setInterval(poll,3000);
    return()=>{mounted=false;clearInterval(timer);};
  },[check,refreshReport]);
  async function command(action:"start"|"resume"|"pause"|"sync"|"inventory"|"mers"|"mers-cancel"){
    const isMers=action==="mers"||action==="mers-cancel";
    const setPending=isMers?setMersSending:setSending;
    const setCommandError=isMers?setMersError:setError;
    setPending(true);setCommandError("");
    try{
      const response=await fetch(`${LOCAL}/${action}`,{method:"POST",headers:{"Content-Type":"application/json"},body:"{}",signal:AbortSignal.timeout(15000)});
      const result=await response.json();if(!response.ok)throw new Error(result.error||"Unable to start this operation.");
      setStatus(result);setReachable(true);
    }catch(e){setCommandError(e instanceof Error?e.message:"Could not reach the desktop updater. Reconnect and check saved progress before trying again.");void check();}
    finally{setPending(false);}
  }
  async function downloadOfficeSetup(){
    setDownloading(true);setDownloadMessage("Preparing your ready-to-use office installer…");
    try{
      const response=await fetch(`${LOCAL}/windows-setup`,{method:"POST",headers:{"Content-Type":"application/json"},body:"{}",cache:"no-store",signal:AbortSignal.timeout(120000)});
      if(!response.ok){const data=await response.json();throw new Error(data.error||"The office installer is unavailable. Retry after reconnecting the desktop connection.");}
      const file=await response.blob();
      if(file.size<1000000)throw new Error("The installer download was incomplete. Please retry.");
      const url=URL.createObjectURL(file),link=document.createElement("a");
      link.href=url;link.download="SBC-NAV-Office-Setup-2.2.1.exe";document.body.appendChild(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
      setDownloadMessage("Download started. Copy this single EXE to the new PC and run it. It includes the private office connection; share it only with authorised operators.");
    }catch(e){setDownloadMessage(e instanceof Error?e.message:"The installer could not download. Reconnect and retry.");}
    finally{setDownloading(false);}
  }
  const busy=Boolean(status?.busy),paused=status?.phase==="paused",run=status?.run;
  const failed=["error","interrupted"].includes(status?.phase||"");
  const resume=Boolean(run&&(paused||(failed&&(status?.adaptive_retry||run.state!=="awaiting_ireps"))));
  const actionLabel=paused?"Resume MCDO update":busy?status?.phase==="login"?"Waiting for IREPS sign-in…":"Update in progress…":failed?"Retry MCDO update":"Run MCDO update";
  const mers=status?.mers;
  const mersApplying=mers?.busy&&mers.phase==="applying";
  const ready=reachable&&status?.configured&&!sending&&!mersApplying;
  const oracleOnly=run?.mode==="sheets_to_oracle";
  const steps=[
    {label:"Read IREPS payments and contract status",done:Boolean(run?.result?.earnings_verified)||["validating","applying","complete"].includes(status?.phase||""),active:["login","collecting","validating"].includes(status?.phase||""),skip:oracleOnly},
    {label:"Update and verify both Google Sheets",done:Boolean(run?.result?.earnings_verified&&run?.result?.master_verified),active:status?.phase==="applying"&&run?.result?.active_stage!==5,skip:oracleOnly},
    {label:"Import and verify Oracle",done:run?.state==="complete",active:status?.phase==="applying"&&run?.result?.active_stage===5,skip:false}
  ];
  const updateState=!reachable?(checking?"Connecting":"Offline"):!status?.configured?"Setup needed":
    paused?"Paused":busy?"Running":failed?"Needs attention":status?.phase==="complete"?"Verified":"Ready";
  const detailsClass=`${mcdoCard} group`;
  const accessoryHeading="focus-ring flex cursor-pointer list-none items-center gap-3 rounded-2xl p-4 text-sm font-bold text-ink [&::-webkit-details-marker]:hidden";
  return <div className="space-y-5 py-1">
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4" aria-label="MCDO overview">
      <McdoMetric icon={ReceiptText} accent="indigo" label="Latest receipt" value={date(summary?.earnings.latest_receipt_date)} detail="Latest payment recorded in Oracle"/>
      <McdoMetric icon={ShieldCheck} accent="teal" label="IREPS checked through" value={summary?.last_verified_check?.through||"Not yet checked"} detail="Most recent verified receipt coverage"/>
      <McdoMetric icon={Activity} accent="blue" label="Daily updater" value={updateState} detail="Scheduled at 9:30 AM IST" wide/>
    </dl>
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
    <McdoWorkspace icon={RefreshCw} accent="blue" title="Daily update" detail="Receipts, pending dues, contracts and auction schedules">
      {!reachable&&<div className="mb-4 rounded-lg border border-amber-400 p-4 text-sm" role="status">
        <p className="font-bold">{checking?"Connecting to the desktop updater…":"Connect this computer"}</p>
        {!checking&&<><p className="mt-2">Open <strong>SBC NAV Updater</strong> on your desktop. If Chrome asks to connect to devices on your local network, allow access for SBC NAV, then choose Reconnect.</p><div className="mt-3 flex gap-3"><a className="font-bold text-blue underline" href="sbcnav-updater://open">Open desktop connection</a><button className="font-bold text-blue underline" onClick={()=>{setChecking(true);void check();}}>Reconnect</button></div><p className="mt-2 text-xs text-muted">No operator key or browser extension is required on this configured PC. The connection starts automatically when you sign in to Windows.</p></>}
      </div>}
      {reachable&&!status?.configured&&<p role="alert" className="mb-4 text-sm text-red-700">The desktop connection needs administrator setup on this computer.</p>}
      <div className="flex flex-wrap gap-3">
        <Button onClick={()=>command(resume?"resume":"start")} disabled={!ready||(busy&&!paused)}>{paused?<Play size={16}/>:<RefreshCw size={16}/>} {actionLabel}</Button>
        {busy&&!paused&&<Button variant="secondary" onClick={()=>command("pause")} disabled={!ready}><Pause size={16}/>Pause safely</Button>}
      </div>
      {status?.start&&status.end&&busy&&<p className="mt-3 text-xs text-muted">Checking {status.start} to {status.end}. Existing invoices are skipped.</p>}
      {reachable&&status&&<UpdateProgress status={status}/>}
      {reachable&&status?.message&&<p role="status" aria-live="polite" className="mt-4 text-sm leading-relaxed text-ink">{status.message}</p>}
      {(error||status?.error)&&<p role="alert" className="mt-4 rounded-lg border border-red-300 p-3 text-sm text-red-700">{error||status?.error}</p>}
      <section className="mt-4 border-t border-line pt-4" aria-labelledby="mers-update-heading">
        <h3 id="mers-update-heading" className="text-sm font-bold text-ink">MERS receipts</h3>
        <div className="mt-3 flex flex-wrap gap-3">
          <Button variant="secondary" onClick={()=>command("mers")} disabled={!reachable||!status?.configured||!mers||mersSending||mers.busy}>
            <ReceiptText size={16}/>{mers?.busy?"MERS in progress…":mers?.phase==="error"||mers?.phase==="interrupted"?"Retry MERS":"Run MERS update"}
          </Button>
          {mers?.busy&&!mersApplying&&<Button variant="secondary" disabled={mersSending} onClick={()=>command("mers-cancel")}>Cancel MERS</Button>}
        </div>
        <p className="mt-2 text-xs text-muted" role="status">{reachable&&!mers?"Update SBC NAV Updater to run MERS separately.":mers?.message||"Opens MERS in Chrome for Railway Authority sign-in when needed."}</p>
        {(mersError||mers?.error)&&<p role="alert" className="mt-2 text-sm text-red-700">{mersError||mers?.error}</p>}
      </section>
      {run&&<details className="mt-4 border-t border-line pt-3"><summary className="focus-ring cursor-pointer text-sm font-semibold text-ink">Update details</summary>
      {run&&<>
        <ol aria-label="Update progress" className="mt-4 grid gap-2">{steps.map(s=><li key={s.label} className="flex flex-wrap justify-between gap-x-4 gap-y-1 rounded-lg border border-line p-3 text-sm"><span className="font-semibold">{s.label}</span><span className="flex items-center gap-1.5 text-muted">{s.skip?"Skipped":s.done?<><CheckCircle2 size={15}/>Verified</>:s.active?"In progress":paused?"Paused":"Waiting"}</span></li>)}</ol>
        {run.summary&&<p className="mt-4 text-sm text-muted">{run.summary.new_invoices??0} new invoices · {run.summary.new_contracts??0} new contracts · {money(run.summary.earnings_amount)} licence earnings</p>}
        {run.warnings?.map((w,i)=><p key={i} className="mt-2 text-xs text-amber-700">{w}</p>)}
        {Boolean(run.overdue?.length)&&<div className="mt-4 overflow-auto"><table className="w-full text-left text-xs"><caption className="mb-2 text-left font-bold">Payments unpaid beyond the seven-day grace period</caption><thead><tr>{["Contract","Contractor","Amount due","Due date","Grace ends","Days past grace"].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{run.overdue?.map((r,i)=><tr key={i}>{r.map((v,j)=><td key={j} className="border-t border-line p-2">{String(v)}</td>)}</tr>)}</tbody></table></div>}
      </>}
      </details>}
      <details className="mt-4 border-t border-line pt-3"><summary className="cursor-pointer text-sm font-bold">Activity and other options</summary>
        <div className="mt-3 flex flex-wrap gap-3">
          {status?.inventory_retry&&<Button variant="secondary" disabled={!ready||busy} onClick={()=>command("inventory")}>Run full reconciliation</Button>}
          <Button variant="secondary" disabled={!ready||busy} onClick={()=>command("sync")}>Import existing Sheets into Oracle</Button>
          <Button variant="secondary" onClick={()=>refreshReport()}>Refresh report</Button>
        </div>
        <pre className="mt-4 max-h-64 overflow-auto whitespace-pre-wrap text-xs text-muted">{status?.logs.join("\n")||"No activity in this connection yet."}</pre>
      </details>
      {reportError&&<p role="alert" className="mt-3 text-sm text-red-700">{reportError}</p>}
    </McdoWorkspace>
    <McdoMonthly refreshKey={[status?.phase==="complete"?status.run?.run_id:"",mers?.phase==="complete"?mers.run?.run_id:""].join(":")}/>
    </div>
    <div className="grid items-start gap-4 lg:grid-cols-2">
    <details className={detailsClass}><summary className={accessoryHeading}><McdoIcon icon={CalendarClock} accent="teal" compact/>Payments and contract expiry<ChevronDown aria-hidden="true" size={16} className="ml-auto shrink-0 text-muted group-open:rotate-180"/></summary><div className="border-t border-line p-3 sm:p-4"><McdoDeadlines data={summary?.deadlines}/></div></details>
    <details className={detailsClass}><summary className={accessoryHeading}><McdoIcon icon={MonitorDown} accent="slate" compact/>Install on another PC<ChevronDown aria-hidden="true" size={16} className="ml-auto shrink-0 text-muted group-open:rotate-180"/></summary><div className="border-t border-line p-4 sm:p-5">
      <p className="text-sm text-muted">Run setup on Windows 10 or 11. It installs the desktop connection and shortcuts, offers missing Chrome and IREPS Signer, and verifies your digital-token sign-in before showing Ready.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {reachable&&status?.installer_available?<Button onClick={downloadOfficeSetup} disabled={downloading}><Download size={16}/>{downloading?"Preparing download…":"Download ready-to-use office setup (.exe)"}</Button>:<a className="focus-ring inline-flex h-11 items-center gap-2 rounded-lg border border-accent bg-accent px-4 text-sm font-extrabold text-white" href="/downloads/sbc-nav-windows"><Download size={16}/>Download Windows setup (.exe)</a>}
        <span className="text-xs text-muted">64-bit Windows · Version 2.2.1</span>
      </div>
      <p className="mt-3 text-xs text-muted">{reachable&&status?.installer_available?"This office installer includes the saved connection. Copy the EXE to the new PC; no separate key file is needed.":"For setup with the office connection included, download the ready-to-use office EXE from MCDO on an already connected office PC. The public installer needs that private connection during setup."}</p>
      {downloadMessage&&<p role="status" aria-live="polite" className="mt-3 text-sm font-bold text-ink">{downloadMessage}</p>}
    </div></details>
    </div>
  </div>;
}
