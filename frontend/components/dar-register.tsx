"use client";

import {useEffect, useRef, useState, type FormEvent} from "react";
import {DarAnalysis,counts,dimensionNames,value,isOpen,dueState} from "./dar-analysis";
import {LayoutDashboard,Files,Timer,CircleCheck,CircleDashed,Table2,LockKeyhole, Plus, X} from "lucide-react";
async function darResponse<T>(response:Response, fallback:string):Promise<T>{
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data)throw Error(typeof data?.detail==="string"?data.detail:typeof data?.message==="string"?data.message:fallback);
  return data;
}
import {designations, workbookAuthority, newCaseFields, sources, blank, closed, labels, parseRegister, statuses, summarize, today, type DarCase, type Register} from "../lib/dar";

const button = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50";
const primary = "rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50";
const input = "min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";
const panel = "rounded-xl border border-slate-200 bg-white";
const sections = ["Overview","Case register","Open cases","Closed cases","Status missing","DPO summary"];
const summaryHeaders = ["Current status","VIG major","VIG minor","Non-VIG major","Non-VIG minor","Unclassified","Total"];
type Grant = {grant:string;expires:number};

function request(endpoint:string, grant:string, body?:object) {
  return fetch("/api/dar/"+endpoint, {
    method:body?"POST":"GET", cache:"no-store", keepalive:endpoint==="lock",
    headers:{"Content-Type":"application/json","X-DAR-Token":grant},
    body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)
  });
}
function message(e:unknown) {
  return e instanceof Error ? e.message : "Unable to open the register.";
}

export function DarRegister() {
  const [access,setAccess]=useState<Grant|null>(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const mounted=useRef(false);
  const current=useRef("");
  function lock(reason="") {
    const grant=current.current;
    current.current="";
    if(grant) void request("lock",grant,{}).catch(()=>{});
    setAccess(null);
    setError(reason);
  }
  useEffect(()=>{
    mounted.current=true;
    const close=()=>lock();
    window.addEventListener("pagehide",close);
    return ()=>{
      mounted.current=false;
      window.removeEventListener("pagehide",close);
      if(current.current) void request("lock",current.current,{}).catch(()=>{});
    };
  },[]);
  useEffect(()=>{
    if(!access)return;
    const timeout=setTimeout(()=>lock("DAR session expired."),access.expires*1000-Date.now());
    return ()=>clearTimeout(timeout);
  },[access]);
  async function unlock(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const password=new FormData(e.currentTarget).get("password");
    e.currentTarget.reset();
    setBusy(true);setError("");
    try {
      const data=await darResponse<Grant>(await request("unlock","",{password}),"Unlock failed.");
      if(!mounted.current){void request("lock",data.grant,{}).catch(()=>{});return;}
      current.current=data.grant;
      setAccess(data);
    } catch(e){setError(message(e));} finally{setBusy(false);}
  }
  if(access)return <Workspace grant={access.grant} lock={lock}/>;
  return <form method="post" onSubmit={unlock} className={panel+" mx-auto mt-10 max-w-md space-y-5 overflow-hidden p-7 shadow-sm"}>
    <div className="-mx-7 -mt-7 flex items-center gap-4 bg-[#10293a] px-7 py-6 text-white">
      <LockKeyhole className="text-teal-300" size={26}/><div><div className="text-xs font-semibold uppercase tracking-widest text-teal-200">SBC Division</div><h1 className="text-xl font-bold">DAR case register</h1></div>
    </div>
    
    <p className="text-sm text-slate-600">Enter your DAR password to view personnel records. DAR locks after 15 minutes or when you leave this workspace.</p>
    <label className="block text-sm">DAR password<input type="password" name="password" required maxLength={256} autoComplete="off" className={input+" mt-2 w-full"}/></label>
    <button disabled={busy} className={primary+" w-full"}>Unlock DAR</button>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  </form>;
}

function Workspace({grant,lock}:{grant:string;lock:(reason?:string)=>void}){
  const [data,setData]=useState<Register|null>(null);
  const [page,setPage]=useState(0);
  const [query,setQuery]=useState("");
  const [filters,setFilters]=useState<Record<number,string>>({});
  const [due,setDue]=useState("");
  const [navOpen,setNavOpen]=useState(false);
  const [review,setReview]=useState(false);
  const [more,setMore]=useState(false);
  const [sort,setSort]=useState("File no.");
  const [draft,setDraft]=useState<DarCase|null>(null);
  const [pending,setPending]=useState<DarCase[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function sync(changes?:DarCase[]){
    setBusy(true);setError("");
    try {
      const response=await request("cases",grant,changes?{version:data?.version,cases:changes}:undefined);
      if([401,403].includes(response.status)){lock("Access expired. Unlock again.");return;}
      const updated=await darResponse<Register>(response,"Could not load DAR.");
      setData(updated);setDraft(null);setPending([]);
      if(changes){clear();navigate(1);}
    } catch(e){setError(message(e));}finally{setBusy(false);}
  }
  useEffect(()=>{void sync();},[grant]);
  async function preview(file:File){
    setError("");setBusy(true);setPending([]);
    try {
      const {default:read}=await import("read-excel-file");
      const {cases}=parseRegister(await read(file,{sheet:"Sheet2"}));
      if(!cases.length)throw Error();
      setPending(cases.map(blank));
    }catch{setError("Could not read cases. Choose a DAR workbook with a Sheet2 register.");}
    finally{setBusy(false);}
  }
  function navigate(i:number){setPage(i);setNavOpen(false);window.scrollTo(0,0);}
  function clear(){setQuery("");setFilters({});setDue("");setReview(false);}
  const cases=data?.cases??[];
  const matches=cases.filter(c=>(!review||(!c.fields[19]&&!!c.fields[21]))&&Object.entries(filters).every(([k,v])=>!v||value(c,+k)===v)&&
    (!due||dueState(c)===due)&&[...c.fields,c.action,c.due].some(v=>v.toLowerCase().includes(query.trim().toLowerCase())));
  const groups=[matches,matches,matches.filter(isOpen),matches.filter(closed),matches.filter(c=>!c.fields[19]),matches];
  const visible=[...groups[page]].sort((a,b)=>{
    const key=(c:DarCase)=>sort==="Due date"?c.due||"9999":c.fields[sort==="Employee"?6:sort==="Station"?9:5];
    return key(a).localeCompare(key(b),"en",{numeric:true});
  });
  async function download(format:"PDF"|"Excel"){
    setBusy(true);setError("");
    try{
      const {exportRegister}=await import("../lib/dar-export");
      await exportRegister(format,visible,sections[page],summaryHeaders);
    }catch{setError("Could not generate the "+format+" download. Please try again.");}
    finally{setBusy(false);}
  }
  const summary=page===5;
  const icons=[LayoutDashboard,Files,Timer,CircleCheck,CircleDashed,Table2];
  const active=[...Object.entries(filters).filter(([,v])=>v).map(([k,v])=>dimensionNames[+k]+" · "+v),due,query,review?"Penalty advice dated, status missing":""].filter(Boolean);
  function dropdown(i:number){
    return <select key={i} aria-label={dimensionNames[i]} className={input+" w-full truncate"} value={filters[i]||""} onChange={e=>setFilters({...filters,[i]:e.target.value})}>
      <option value="">{dimensionNames[i]} · All</option>
      {counts(cases,i).map(([v])=><option key={v} value={v}>{v}</option>)}
    </select>;
  }
  return <div className="grid min-w-0 gap-5 lg:grid-cols-[212px_minmax(0,1fr)]">
    <aside className="min-w-0 print:hidden">
      <div className="rounded-2xl bg-[#10293a] p-3 text-white lg:sticky lg:top-5">
        <div className="flex items-center justify-between gap-2 lg:hidden">
          <button className="rounded-lg bg-teal-600 px-3 py-2 text-sm font-bold" aria-expanded={navOpen} onClick={()=>setNavOpen(!navOpen)}>DAR menu {navOpen?"−":"+"}</button>
          <button onClick={()=>lock()} className="flex items-center gap-2 px-2 text-sm"><LockKeyhole size={15}/>Lock DAR</button>
        </div>
        <div className="hidden px-3 pb-4 pt-2 lg:block"><h1 className="text-2xl font-bold">DAR</h1><span className="text-xs text-slate-300">Commercial · SBC Division</span></div>
        <nav aria-label="DAR" className={(navOpen?"mt-2 grid grid-cols-2":"hidden")+" gap-1 lg:grid lg:grid-cols-1"}>
          {sections.map((name,i)=>{const Icon=icons[i];return <button key={name} onClick={()=>navigate(i)} aria-current={i===page?"page":undefined}
            className={"flex items-center gap-2 rounded-xl px-3 py-3 text-left text-sm font-semibold "+(i===page?"bg-teal-600 text-white":"text-slate-200 hover:bg-white/10")}>
            <Icon size={16}/>{name}{data&&i>0&&i<5&&<span className="ml-auto text-xs">{groups[i].length}</span>}</button>;})}
        </nav>
        <button onClick={()=>lock()} className="mt-3 hidden w-full items-center lg:flex gap-2 border-t border-white/20 px-3 py-3 text-sm"><LockKeyhole size={15}/>Lock DAR</button>
      </div>
    </aside>
    <section className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-2xl font-bold tracking-tight">{sections[page]}</h2>
          {data&&<p className="mt-1 text-sm text-slate-500">{visible.length} of {cases.length} cases · DAR register</p>}</div>
        <div className="flex flex-wrap gap-2 print:hidden">
          {(["PDF","Excel"] as const).map(format=><button key={format} className={button+" text-teal-800"} disabled={busy||!visible.length} onClick={()=>void download(format)}>Download {format}</button>)}
          <button className={button} disabled={busy} onClick={()=>void sync()}>Reload</button>
          {summary?<button className={button} onClick={()=>window.print()}>Print summary</button>:<>
            <label className={button+" relative cursor-pointer focus-within:ring-2"}>Import workbook
              <input type="file" accept=".xlsx" disabled={!data||busy} className="absolute inset-0 w-full cursor-pointer opacity-0"
                onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void preview(file);}}/>
            </label>
            <button className={primary+" flex items-center gap-1"} disabled={!data||busy} onClick={()=>{setError("");const item=blank();item.fields[2]=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kolkata"}).format(new Date());setDraft(item);}}><Plus size={16}/>New case</button>
          </>}
        </div>
      </div>
      {pending.length>0&&<div className={panel+" space-y-3 p-4 text-sm"}>
        <p>Import {pending.length} cases into the shared DAR register? Only case fields from Sheet2 will be sent to the server. Duplicate file numbers will stop the import.</p>
        <button className={primary} disabled={busy} onClick={()=>void sync(pending)}>Confirm import</button>{" "}
        <button className={button} disabled={busy} onClick={()=>setPending([])}>Cancel</button>
      </div>}
      {error&&!draft&&<p role="alert" className="text-sm text-red-700">{error}</p>}
      {busy&&<p role="status">Working…</p>}
      {data&&<div className={panel+" space-y-3 p-4 print:hidden"}>
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" aria-label="Search cases" placeholder="Search files, employees, stations or remarks" value={query} onChange={e=>setQuery(e.target.value)} className={input+" w-full sm:flex-1"}/>
          <button className={button} aria-expanded={more} onClick={()=>setMore(!more)}>{more?"Fewer filters":"More filters"}</button>
          <button className="px-2 text-sm font-semibold text-teal-800" onClick={clear}>Clear filters</button>
        </div>
        <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
          {[4,3,9,19].map(dropdown)}
          {more&&<>{[7,8,13,16,1].map(dropdown)}
            <select className={input} aria-label="Due date filter" value={due} onChange={e=>setDue(e.target.value)}>
              <option value="">Due date · All</option>{["Overdue","Due today","Upcoming","No due date","Closed"].map(d=><option key={d}>{d}</option>)}
            </select></>}
        </div>
      </div>}
      {active.length>0&&<p className="break-words text-sm font-medium text-teal-800">{active.join(" / ")}</p>}
      {data&&page===0&&<DarAnalysis review={()=>{setReview(true);navigate(4);}} rows={matches} go={navigate} pick={(i,v)=>{setFilters({...filters,[i]:v});navigate(1);}} deadline={v=>{setDue(v);setMore(true);navigate(1);}}/>}
      {data&&page!==0&&<div className={panel+" overflow-x-auto print:overflow-visible"}>
        {!summary&&<div className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
          <span>Choose a file to view its details and history.</span>
          <label>Sort by <select className={input} value={sort} onChange={e=>setSort(e.target.value)}>{["File no.","Employee","Station","Due date"].map(n=><option key={n}>{n}</option>)}</select></label>
        </div>}
        {!summary&&<div className="divide-y border-t md:hidden">{visible.map(c=>
          <button key={c.id} disabled={busy} onClick={()=>{setError("");setDraft(c);}} className="block w-full space-y-1 p-4 text-left text-sm">
            <span className="block font-bold text-teal-800">{c.fields[5]}</span>
            <span className="block font-semibold">{c.fields[6]} · {c.fields[9]||"Station unknown"}</span>
            <span className="block text-slate-500">{c.fields[4]||"Charge not recorded"} · {c.fields[19]||"Status missing"}</span>
            {c.due&&!closed(c)&&<span className="block">{dueState(c)} · {c.due}</span>}
          </button>)}</div>}
        <table className={(summary?"":"hidden md:table ")+"w-full text-left text-sm print:text-xs"}>
          <thead className="bg-slate-50 text-slate-600"><tr>{(summary?summaryHeaders:["File no.","Employee","Station","Charge","Category","Current status","Next action"]).map(h=><th className="px-3 py-3" key={h}>{h}</th>)}</tr></thead>
          <tbody>{summary?summarize(matches.map(c=>c.fields)).map((row,i)=><tr key={i} className="border-t last:bg-teal-50 last:font-bold">{row.map((v,j)=><td key={j} className="p-3 print:p-1">{v}</td>)}</tr>):
            visible.map(c=>{
              const f=c.fields;
              const overdue=!closed(c)&&c.due&&c.due<today();
              const color=closed(c)?"bg-emerald-50 text-emerald-800":overdue?"bg-red-50 text-red-800":/under inquiry/i.test(f[19])?"bg-blue-50 text-blue-800":"bg-amber-50 text-amber-900";
              return <tr key={c.id} className="cursor-pointer border-t hover:bg-slate-50" onClick={()=>{if(!busy){setError("");setDraft(c);}}}>
                <td className="p-3"><button disabled={busy} className="text-left font-semibold text-emerald-800">{f[5]}</button></td>
                {[6,9,4,3].map(i=><td key={i} className="p-3">{f[i]||"—"}</td>)}
                <td className="p-3"><span className={"inline-block rounded-md px-2 py-1 text-xs "+color}>{f[19]||"Status not recorded"}</span></td>
                <td className="p-3">{closed(c)?"—":<>{c.action||"—"}<div className={overdue?"font-semibold text-red-700":"text-slate-500"}>{overdue?"Overdue · ":""}{c.due}</div></>}</td>
              </tr>;
            })}</tbody>
        </table>
        {!summary&&!visible.length&&<p className="p-6 text-sm text-slate-600">{cases.length?"No matching cases.":"Import the DAR workbook or add a new case to start."}</p>}
        {summary&&<p className="p-4 text-xs text-slate-600">Summary of the current selection. Unclassified means the vigilance category or charge type is missing or unrecognised.</p>}
      </div>}
    </section>
    {draft&&<CasePanel cases={cases} initial={draft} busy={busy} error={error} onClose={()=>{setDraft(null);setError("");}} save={row=>void sync([row])}/>}
  </div>;
}

function CasePanel({cases,initial,busy,error,onClose,save}:{cases:DarCase[];initial:DarCase;busy:boolean;error:string;onClose:()=>void;save:(row:DarCase)=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [row,setRow]=useState(initial);
  const [editing,edit]=useState(!initial.id);
  useEffect(()=>{dialog.current?.showModal();},[]);
  const [stations,setStations]=useState<[string,string][]>([]);
  const [unavailable,setUnavailable]=useState(false);
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    if(!editing)return;
    const controller=new AbortController();
    setUnavailable(false);
    fetch("/api/dar/stations",{signal:controller.signal})
      .then(r=>darResponse<[string,string][]>(r,"Station directory unavailable."))
      .then(setStations).catch(()=>{if(!controller.signal.aborted)setUnavailable(true);});
    return ()=>controller.abort();
  },[editing,retry]);
  const names=new Map(stations);
  const sourceOptions=Array.from(new Set([...sources,...cases.map(c=>c.fields[1]).filter(Boolean)])).sort();
  const roles=Array.from(new Set([...designations,...cases.map(c=>c.fields[7]).filter(Boolean)])).sort();
  const fields=row.id?row.fields:newCaseFields(row.fields,cases);
  const order=[5,0,2,1,6,7,9,8,3,4,13,10,11,12,14,15,16,17,18,19,20,21,22];
  return <dialog ref={dialog} aria-label="DAR case details" onCancel={e=>{e.preventDefault();if(!busy)onClose();}}
    className="fixed inset-y-0 ml-auto mr-0 h-dvh max-h-none w-full max-w-lg overflow-y-auto bg-white text-slate-900 shadow-xl backdrop:bg-slate-900/40">
    <form autoComplete="off" onSubmit={e=>{e.preventDefault();if(editing&&!busy&&fields[5])save({...row,fields});}}>
      <div className="sticky top-0 flex items-center justify-between border-b bg-white p-5">
        <h2 className="text-lg font-bold">{initial.id?initial.fields[5]:"New DAR case"}</h2>
        <button type="button" disabled={busy} aria-label="Close case" onClick={onClose}><X/></button>
      </div>
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        {order.map(i=>{
          const options=i===7?roles:i===1?sourceOptions:i===9?Array.from(names.keys()):i===3?["VIG","Non Vig"]:i===4?["Major","Minor"]:null;
          const required=i===6||(!row.id&&[1,2,3,4,7,9,19].includes(i));
          const change=(v:string)=>{
            const next=[...fields];
            next[i]=v;
            if(i===7||i===4){
              const mapped=workbookAuthority(next[7],next[4]);
              if(mapped||i===7||fields[13]===workbookAuthority(fields[7],fields[4]))next[13]=mapped;
            }
            setRow({...row,fields:next});
          };
          if(editing&&(i===3||i===4)){
            const choices=Array.from(new Set([...options,initial.fields[i]])).filter(Boolean);
            return <fieldset key={i} disabled={busy} className="min-w-0">
              <legend className="mb-1 text-xs text-slate-500">{labels[i]}{required?" *":""}</legend>
              <div className="flex flex-wrap gap-2">
                {choices.map(v=><label key={v} className="cursor-pointer">
                  <input type="radio" name={"dar-"+i} className="peer sr-only" value={v} checked={fields[i]===v} required={required} onChange={()=>change(v)}/>
                  <span className="inline-flex min-h-10 items-center rounded-full border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-700 hover:border-teal-600 peer-checked:border-teal-700 peer-checked:bg-teal-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-teal-500 peer-focus-visible:ring-offset-2">{v}</span>
                </label>)}
              </div>
            </fieldset>;
          }
          const props={className:input+" w-full",value:fields[i],required,disabled:busy};
          return <label key={i} className={[11,19,20].includes(i)?"sm:col-span-2":""}>
            <span className="mb-1 block text-xs text-slate-500">{labels[i]}{editing&&required?" *":""}</span>
            {!editing||i===22?<span className="block whitespace-pre-wrap break-words text-sm font-medium">{fields[i]||"—"}</span>:
              i===13?<><input {...props} placeholder="Enter authority" list="dar-authorities" onChange={e=>change(e.target.value)}/>
                <small className="block mt-1 text-slate-500">{workbookAuthority(fields[7],fields[4])===fields[13]&&fields[13]?"From the DAR workbook":!fields[7]||!fields[4]?"Choose designation and charge type.":!workbookAuthority(fields[7],fields[4])?"No workbook match. Enter manually.":"Manual override"}</small></>:
              i===5||i===0?<input {...props} readOnly className={input+" w-full bg-slate-50 font-semibold text-teal-900"} placeholder={i===5?"Enter employee and charge type":"Automatic"}/>:
              i===2&&!row.id?<input {...props} type="date" value={fields[i].split("/").reverse().join("-")} onChange={e=>change(e.target.value.split("-").reverse().join("/"))}/>:
              options?<><select {...props} disabled={busy||(i===9&&!stations.length)} onChange={e=>change(e.target.value)}>
                <option value="">{i===9&&!stations.length?(unavailable?"Stations unavailable":"Loading stations…"):"Select…"}</option>
                {Array.from(new Set([...options,fields[i]])).filter(Boolean).map(v=><option key={v} value={v}>{i===9&&names.get(v)?v+" — "+names.get(v):v}</option>)}
              </select>{i===9&&unavailable&&<button type="button" className="text-sm font-semibold text-teal-800 underline" onClick={()=>setRetry(retry+1)}>Retry loading stations</button>}</>:
              [11,20].includes(i)?<textarea {...props} rows={3} onChange={e=>change(e.target.value)}/>:
              <input {...props} list={i===19?"dar-status":undefined} onChange={e=>change(e.target.value)}/>}
          </label>;
        })}
        <datalist id="dar-authorities"><option value="ACM"/><option value="Sr.DCM"/></datalist>
        <datalist id="dar-status">{statuses.map(s=><option key={s} value={s}/>)}</datalist>
        <label><span className="block text-xs text-slate-500">Next action</span>{editing?<input className={input+" w-full"} value={row.action} onChange={e=>setRow({...row,action:e.target.value})}/>:row.action||"—"}</label>
        <label><span className="block text-xs text-slate-500">Due date</span>{editing?<input className={input+" w-full"} type="date" value={row.due} onChange={e=>setRow({...row,due:e.target.value})}/>:row.due||"—"}</label>
        {row.id&&<div className="border-t pt-4 sm:col-span-2"><h3 className="font-semibold">Status history</h3>
          {row.history.map(h=><p className="mt-2 text-sm" key={h.at}>{new Date(h.at).toLocaleString("en-IN")} · {h.status||"Status not recorded"}</p>)}
        </div>}
      </div>
      <div className="sticky bottom-0 border-t bg-white p-4">
        {error&&<p role="alert" className="mb-2 text-sm text-red-700">{error}</p>}
        {editing?<button key="save" disabled={busy||(!row.id&&(!stations.length||!fields[5]))} className={primary}>Save case</button>:
          <button key="edit" type="button" className={primary} onClick={()=>{if(!fields[13])setRow({...row,fields:fields.map((v,i)=>i===13?workbookAuthority(fields[7],fields[4]):v)});edit(true);}}>Edit case</button>}
      </div>
    </form>
  </dialog>;
}
