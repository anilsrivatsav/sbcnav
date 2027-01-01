"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {Download,FolderOpen,RefreshCw,FileSpreadsheet,CheckCircle2} from "lucide-react";
import {fetchJson} from "../lib/api";
import {Button} from "./ui";
import {McdoWorkspace} from "./mcdo-cards";

type Counts={registered:number|string;leased:number|string;newly_created:number|string};
type Configuration={annual_target_crore:string|null;target_source:string;earnings_complete:boolean;earnings_checked_through:string|null;earnings_note:string;asset_position_date:string|null;asset_source:string;assets:Record<string,Counts>;assets_verified:boolean};
type Version={id:string;version:number;filename:string;created_at:string};
type Monthly={period:string;month_name:string;status:string;issues:string[];pending:string[];versions:Version[]};
type Overview={years:string[];selected_year:string;months:Monthly[]};
type Report=Monthly&{action_plan?:{issue_month:string;verified:boolean};origin?:string;notes?:string[];revision:number;configuration:Configuration;fingerprint:string;asset_categories:string[];earnings:Record<string,string|null>;policies_crore:Record<string,string>;row_count:number;source:{filename:string;imported_at:string}|null};
type FileHandle={createWritable:()=>Promise<{write:(blob:Blob)=>Promise<void>;close:()=>Promise<void>}>};
type Directory={name:string;getFileHandle:(name:string,options?:{create:boolean})=>Promise<FileHandle>;queryPermission:(options:{mode:string})=>Promise<string>;requestPermission:(options:{mode:string})=>Promise<string>};
const blank:Configuration={annual_target_crore:null,target_source:"",earnings_complete:false,earnings_checked_through:null,earnings_note:"",asset_position_date:null,asset_source:"",assets:{},assets_verified:false};
const api="/api/mcdo/monthly";
const input="soft-inset w-full rounded-lg border border-line p-2 text-sm text-ink";
const format=(v:string|null|undefined)=>v==null?"—":Number(v).toLocaleString("en-IN",{maximumFractionDigits:6});
const defaultFolder="D:\\ANIL\\Publicity files\\MCDO\\MCDO\\All Files";
function indiaPeriod(){const parts=new Intl.DateTimeFormat("en",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit"}).formatToParts(new Date());return `${parts.find(p=>p.type==="year")?.value}-${parts.find(p=>p.type==="month")?.value}`;}

async function folderStore(value?:Directory){
  return new Promise<Directory|undefined>((resolve,reject)=>{
    const open=indexedDB.open("sbcnav-mcdo-downloads",1);
    open.onupgradeneeded=()=>open.result.createObjectStore("preferences");
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction("preferences",value?"readwrite":"readonly"),store=tx.objectStore("preferences");
      const request=value?store.put(value,"folder"):store.get("folder");
      let saved:Directory|undefined;
      request.onsuccess=()=>{saved=value||request.result;};
      tx.oncomplete=()=>{db.close();resolve(saved);};
      tx.onerror=()=>{db.close();reject(tx.error);};
    };
  });
}

export function McdoMonthly({refreshKey=""}:{refreshKey?:string}){
  const [overview,setOverview]=useState<Overview|null>(null),[year,setYear]=useState(""),[period,setPeriod]=useState("");
  const [report,setReport]=useState<Report|null>(null),[config,setConfig]=useState<Configuration>(blank);
  const [busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
  const [authenticated,setAuthenticated]=useState(false);
  const [desktopAuth,setDesktopAuth]=useState(false);
  const [folder,setFolder]=useState<Directory|null>(null),[dirty,setDirty]=useState(false);
  const [selectedVersion,setSelectedVersion]=useState("");
  const sequence=useRef(0);
  const loadOverview=useCallback(async()=>{
    const result:Overview=await fetchJson(`${window.location.origin}${api}${year?`?year=${encodeURIComponent(year)}`:""}`);
    setOverview(result);
    return result;
  },[year]);
  useEffect(()=>{
    let active=true;setError("");
    loadOverview().then(result=>{if(active)setPeriod(old=>result.months.some(m=>m.period===old)?old:result.months.filter(m=>m.versions.length).at(-1)?.period||result.months.filter(m=>m.period<indiaPeriod()).at(-1)?.period||result.months[0].period);}).catch(e=>{if(active)setError(e.message);});
    return()=>{active=false;};
  },[loadOverview,refreshKey]);
  useEffect(()=>{
    let active=true;
    fetchJson(`${window.location.origin}/api/mcdo/session`).then(()=>{if(active)setAuthenticated(true);}).catch(()=>{});
    fetch("http://127.0.0.1:48722/status",{cache:"no-store",signal:AbortSignal.timeout(5000)}).then(r=>r.json()).then(s=>{if(active&&s.configured&&s.monthly_reports){setDesktopAuth(true);setAuthenticated(true);}}).catch(()=>{});
    folderStore().then(saved=>{if(saved&&active)setFolder(saved);}).catch(()=>{});
    return()=>{active=false;};
  },[]);
  const loadReport=useCallback(async()=>{
    if(!period)return;
    const request=++sequence.current;setLoading(true);setError("");setReport(null);setDirty(false);
    try{
      const data:Report=await fetchJson(`${window.location.origin}${api}/${period}`);
      if(request===sequence.current){setReport(data);setConfig(data.configuration);setSelectedVersion(data.versions[0]?.id||"");}
    }catch(e){if(request===sequence.current)setError(e instanceof Error?e.message:"Report could not load.");}
    finally{if(request===sequence.current)setLoading(false);}
  },[period]);
  useEffect(()=>{void loadReport();return()=>{sequence.current++;};},[loadReport,refreshKey]);
  function change<K extends keyof Configuration>(field:K,value:Configuration[K]){setConfig(old=>({...old,[field]:value}));setDirty(true);setMessage("");}
  async function save(){
    if(!report)return;setBusy(true);setError("");setMessage("");
    try{
      const assets=Object.fromEntries(Object.entries(config.assets).map(([name,counts])=>[name,Object.fromEntries(Object.entries(counts).map(([k,v])=>{if(v===""||!Number.isInteger(Number(v)))throw new Error(`Enter whole-number counts for ${name}.`);return [k,Number(v)];}))]));
      const result:Report=await reportCommand("draft",{expected_revision:report.revision,configuration:{...config,assets}});
      setReport(result);setConfig(result.configuration);setDirty(false);setMessage("Monthly inputs saved and validated.");await loadOverview();
    }catch(e){setError(e instanceof Error?e.message:"Monthly inputs could not save.");}finally{setBusy(false);}
  }
  async function complete(){
    if(!report)return;setBusy(true);setError("");
    try{
      await reportCommand("complete",{fingerprint:report.fingerprint});
      await loadReport();await loadOverview();setMessage("Month completed. Its Excel report is saved and ready to download.");
    }catch(e){setError(e instanceof Error?e.message:"Month could not complete.");}finally{setBusy(false);}
  }
  async function importAssets(file:File){
    setBusy(true);setError("");setMessage("");
    try {
      if(file.size>8000)throw new Error("Use the small, nine-row MCDO asset template.");
      const imported:Pick<Configuration,"assets"|"assets_verified"|"asset_position_date"|"asset_source">=
        await reportCommand("asset-import",{filename:file.name,csv_text:await file.text()});
      setConfig(old=>({...old,...imported}));setDirty(true);
      setMessage("Asset counts loaded. Compare them with the dated IREPS reports, add the report reference, then save.");
    }catch(e){setError(e instanceof Error?e.message:"Asset counts could not be imported.");}
    finally{setBusy(false);}
  }
  async function reportCommand(action:"draft"|"complete"|"asset-import",payload:unknown){
    if(!desktopAuth)return fetchJson(`${window.location.origin}${api}/${period}/${action}`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
    const response=await fetch("http://127.0.0.1:48722/monthly-report",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({period,action,payload}),signal:AbortSignal.timeout(120000)});
    const data=await response.json();if(!response.ok)throw new Error(data.error||"The monthly report could not save. Reload to check saved progress.");return data;
  }
  async function chooseFolder(){
    setError("");
    const picker=(window as unknown as {showDirectoryPicker?: (options:{id:string;mode:string})=>Promise<Directory>}).showDirectoryPicker;
    if(!picker){setMessage(`This browser uses its normal download location. Use Save As to select ${defaultFolder}.`);return;}
    try{const chosen=await picker({id:"sbcnav-mcdo",mode:"readwrite"});setFolder(chosen);await folderStore(chosen);setMessage(`Reports will save in ${chosen.name}. Select the All Files folder at ${defaultFolder}.`);}
    catch(e){if((e as Error).name!=="AbortError")setError("Could not remember this folder. Allow folder access and try again.");}
  }
  async function download(){
    const version=report?.versions.find(v=>v.id===selectedVersion);if(!version)return;
    setBusy(true);setError("");setMessage("");
    try{
      // Request permission while this click still has browser user activation.
      if(folder&&await folder.queryPermission({mode:"readwrite"})!=="granted"&&await folder.requestPermission({mode:"readwrite"})!=="granted")throw new Error("Folder access was not granted. Choose a folder or use Browser downloads.");
      const response=await fetch(`${api}/${period}/download/${version.id}`,{cache:"no-store"});
      if(!response.ok){const data=await response.json();throw new Error(data.detail||"Report download failed.");}
      const blob=await response.blob();
      if(folder){
        let name=version.filename;
        try{await folder.getFileHandle(name);name=name.replace(/\.xlsx$/,`_copy_${Date.now()}.xlsx`);}catch(e){if((e as Error).name!=="NotFoundError")throw e;}
        const handle=await folder.getFileHandle(name,{create:true}),writer=await handle.createWritable();await writer.write(blob);await writer.close();
        setMessage(`Saved ${name} in ${folder.name}.`);
      }else{
        const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=version.filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
        setMessage(`Download started. To save in the MCDO folder, choose ${defaultFolder} in your browser's Save As dialog.`);
      }
    }catch(e){setError(e instanceof Error?e.message:"Could not save the report.");}finally{setBusy(false);}
  }
  const saved=report?.status==="Ready to Download"&&!dirty;
  return <McdoWorkspace icon={FileSpreadsheet} accent="indigo" title="Monthly report" detail="SBC Division · Monthly Excel and Action Plan Word">
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3 sm:grid-cols-[minmax(0,.65fr)_minmax(0,1.35fr)_auto]">
      <label className="grid gap-1 text-xs font-bold">Financial year<select className={input} value={year||overview?.selected_year||""} disabled={busy} onChange={e=>{setYear(e.target.value);setMessage("");}}>{overview?.years.map(y=><option key={y}>{y}</option>)}</select></label>
      <label className="col-span-2 row-start-2 grid min-w-0 gap-1 text-xs font-bold sm:col-span-1 sm:row-start-auto">Month<select className={input} value={period} disabled={busy} onChange={e=>{setPeriod(e.target.value);setMessage("");}}>{overview?.months.map(m=><option key={m.period} value={m.period}>{m.month_name} {m.period.slice(0,4)} · {m.status}</option>)}</select></label>
      <Button variant="secondary" className="col-start-2 row-start-1 sm:col-start-auto sm:row-start-auto" disabled={busy||loading} onClick={()=>{void loadOverview().catch(e=>setError(e instanceof Error?e.message:"Report list could not refresh."));void loadReport();}}><RefreshCw size={15}/>Refresh</Button>
    </div>
    {error&&<p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    {message&&<p role="status" className="mt-3 text-sm font-bold">{message}</p>}
    {loading&&<p role="status" className="mt-3 text-sm">Loading monthly data…</p>}
    {report&&<>
      <div className="mt-5 rounded-xl border border-line bg-surfaceStrong p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-ink">{report.month_name} {period.slice(0,4)}</h3>
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${saved?"bg-emerald-500/10 text-emerald-700 dark:text-emerald-300":"bg-amber-500/10 text-amber-800 dark:text-amber-200"}`}>
            {saved&&<CheckCircle2 aria-hidden="true" size={14}/>}
            {dirty?"Unsaved inputs":report.status}
          </span>
        </div>
        <dl className="my-3 grid grid-cols-2 divide-x divide-line border-y border-line py-3">
          <div className="min-w-0 pr-2 sm:pr-4">
            <dt className="text-xs font-medium text-muted">Monthly earnings</dt>
            <dd className="mt-1 break-words text-lg font-extrabold tabular-nums tracking-tight text-ink">{report.earnings.current_crore!=null?<>₹{format(report.earnings.current_crore)} <span className="text-xs font-semibold text-muted">cr</span></>:"—"}</dd>
          </div>
          <div className="min-w-0 pl-3 sm:pl-5">
            <dt className="text-xs font-medium text-muted">Financial year to date</dt>
            <dd className="mt-1 break-words text-lg font-extrabold tabular-nums tracking-tight text-ink">{report.earnings.cumulative_crore!=null?<>₹{format(report.earnings.cumulative_crore)} <span className="text-xs font-semibold text-muted">cr</span></>:"—"}</dd>
          </div>
        </dl>
        <div className="flex flex-wrap items-end gap-2">
          <Button onClick={download} disabled={busy||!selectedVersion}><Download size={15}/>Download MCDO Excel</Button>
          {report.versions.length>1&&<label className="grid gap-1 text-xs font-bold">Saved version<select className={input} value={selectedVersion} onChange={e=>setSelectedVersion(e.target.value)} disabled={busy}>{report.versions.map(v=><option key={v.id} value={v.id}>Version {v.version}</option>)}</select></label>}
        </div>
        {report.action_plan&&<div className="mt-4 border-t border-line pt-3">
          <h4 className="text-sm font-bold">Action Plan for {report.action_plan.issue_month}</h4>
          <p className="my-2 text-xs text-muted">Reporting period {report.month_name} {period.slice(0,4)} · {report.action_plan.verified?"Verified":"Draft pending IREPS verification"}</p>
          <a className="focus-ring inline-flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm font-semibold" href={`${api}/${period}/action-plan`}><Download size={15}/>{report.action_plan.verified?"Download Action Plan Word":"Download draft Action Plan Word"}</a>
        </div>}
        <details className="mt-3 text-xs text-muted"><summary className="focus-ring cursor-pointer font-semibold">{folder?`Download folder · ${folder.name}`:"Download location"}</summary>
          <p className="mt-2 break-words">{defaultFolder}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={chooseFolder} disabled={busy}><FolderOpen size={14}/>Choose MCDO folder</Button>
            {folder&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>setFolder(null)}>Use browser downloads</Button>}
          </div>
        </details>
      </div>
      <details className="mt-4 border-t border-line pt-3"><summary className="focus-ring cursor-pointer text-sm font-semibold text-ink">Report figures and completion details</summary><div className="mt-3">
      <p className="text-sm text-muted">Cumulative before this month <strong className="ml-1 text-ink">{format(report.earnings.previous_crore)} crore</strong></p>
      {(report.issues.length>0||report.pending.length>0)&&<div className="my-4 rounded-lg border border-amber-300 p-3"><p className="text-sm font-bold">Required before completion</p><ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{[...report.issues,...report.pending].map((issue,i)=><li key={i}>{issue}</li>)}</ul></div>}
      <details className="my-4 rounded-lg border border-line p-3"><summary className="cursor-pointer text-sm font-bold">Monthly inputs and completion</summary>
        {!authenticated&&<p className="my-4 text-sm">Open the configured <strong>SBC NAV Updater</strong> on this PC, then refresh the page to use its saved office connection. Completed reports can be downloaded without reconnecting.</p>}
        {authenticated&&<p className="my-3 text-xs text-muted">Connected through your saved office authorisation. Existing monthly source inputs are shown below for review.</p>}
        <fieldset disabled={!authenticated||busy} className="mt-4 space-y-4 disabled:opacity-60">
          <div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-xs font-bold">Annual SBC target · ₹ crore<input type="number" min="0.000001" step="0.000001" className={input} value={config.annual_target_crore??""} onChange={e=>change("annual_target_crore",e.target.value||null)}/></label><label className="grid gap-1 text-xs font-bold">Target source / order reference<input className={input} value={config.target_source} onChange={e=>change("target_source",e.target.value)}/></label></div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={config.earnings_complete} onChange={e=>change("earnings_complete",e.target.checked)}/>All earnings from 1 April through this month are collected and reconciled, including any months with no earnings.</label>
          <div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-xs font-bold">Earnings verified through<input type="date" className={input} value={config.earnings_checked_through||""} onChange={e=>change("earnings_checked_through",e.target.value||null)}/></label><label className="grid gap-1 text-xs font-bold">Reconciliation reference / remarks<input className={input} value={config.earnings_note} onChange={e=>change("earnings_note",e.target.value)}/></label></div>
          <p className="text-sm">Use IREPS <strong>Asset Utilization Report</strong> and <strong>Asset Utilization Count and Value Report</strong> for SBC. Record the report date and retain its reference. For a previous month, use its dated report or saved snapshot.</p>
          <div className="flex flex-wrap items-center gap-3">
            <a className="text-sm font-semibold underline" href={`${api}/${period}/asset-template`}>Download asset CSV template</a>
            <label className="grid gap-1 text-xs font-bold">Import month-end IREPS asset counts
              <input type="file" accept=".csv,text/csv" className={input} disabled={busy} onChange={e=>{
                const file=e.currentTarget.files?.[0];e.currentTarget.value="";if(file)void importAssets(file);
              }}/>
            </label>
          </div>
          <a href="https://www.ireps.gov.in/epsn/home/showHome.do" target="_blank" rel="noreferrer" className="text-sm font-bold text-accentStrong underline">Open IREPS · E-Reports</a>
          <div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-xs font-bold">Asset report position date<input type="date" className={input} value={config.asset_position_date||""} onChange={e=>change("asset_position_date",e.target.value||null)}/></label><label className="grid gap-1 text-xs font-bold">IREPS report / historical snapshot reference<input className={input} value={config.asset_source} onChange={e=>change("asset_source",e.target.value)}/></label></div>
          <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="mb-2 text-left text-xs text-muted">Enter all nine categories. Empty counts remain missing; zero must be entered explicitly.</caption><thead><tr>{["Asset category","Registered","Leased","New this month","Idle"].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{report.asset_categories.map(category=><tr key={category} className="border-t border-line"><th className="p-2 font-medium">{category}</th>{(["registered","leased","newly_created"] as const).map(field=><td className="p-2" key={field}><input aria-label={`${category} ${field}`} type="number" min="0" step="1" className={`${input} min-w-20`} value={config.assets[category]?.[field]??""} onChange={e=>change("assets",{...config.assets,[category]:{registered:"",leased:"",newly_created:"",...config.assets[category],[field]:e.target.value}})}/></td>)}<td className="p-2">{config.assets[category]?.registered!==undefined&&config.assets[category]?.registered!==""&&config.assets[category]?.leased!==undefined&&config.assets[category]?.leased!==""?Number(config.assets[category].registered)-Number(config.assets[category].leased):"—"}</td></tr>)}</tbody></table></div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={config.assets_verified} onChange={e=>change("assets_verified",e.target.checked)}/>I verified these asset counts against the dated SBC reports for this reporting month.</label>
          <div className="flex flex-wrap gap-2"><Button onClick={save} disabled={busy||!dirty}>Save and validate</Button><Button variant="secondary" onClick={complete} disabled={busy||dirty||report.issues.length>0||report.pending.length>0||report.status==="Ready to Download"}>{report.versions.length?"Complete revised version":"Complete month"}</Button></div>
        </fieldset>
      </details>
      {Boolean(report.notes?.length)&&<details className="my-4 text-sm"><summary className="cursor-pointer font-bold">Source reporting notes · {report.notes?.length}</summary><p className="mt-2 text-xs text-muted">Year/Month and Detailed Head control this report, matching the maintained earnings sheet. Original receipt dates and allocation codes remain unchanged.</p><ul className="mt-2 list-disc space-y-1 pl-5 text-xs">{report.notes?.map((note,i)=><li key={i}>{note}</li>)}</ul></details>}
      <details className="my-4 text-sm"><summary className="cursor-pointer font-bold">Policy totals · ₹ crore</summary><div className="mt-2 grid grid-cols-3 gap-2">{Object.entries(report.policies_crore).map(([code,value])=><p key={code}>{code}: <strong>{format(value)}</strong></p>)}</div><p className="mt-2 text-xs text-muted">Uses NFR earnings excluding GST. PUB and NFR overlap and are not added. The Excel template's percentages show excess / shortfall against target.</p></details>
      </div></details>
      {report.versions.length>0&&report.status!=="Ready to Download"&&<p className="mt-2 text-xs text-muted">Saved versions remain available. Changed source data or inputs require completion of a revised version.</p>}
    </>}
  </McdoWorkspace>;
}
