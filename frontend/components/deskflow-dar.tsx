"use client";

import {useEffect, useRef, useState, type FormEvent} from "react";
import {LockKeyhole, Plus, X} from "lucide-react";
import {deskflowResponse} from "../lib/deskflow-errors";
import {blank, closed, labels, parseRegister, statuses, summarize, today, type DarCase, type Register} from "../lib/dar";

const button = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50";
const primary = "rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50";
const input = "min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";
const panel = "rounded-xl border border-slate-200 bg-white";
const sections = ["Case register","Open cases","Closed cases","DPO summary"];
const summaryHeaders = ["Current status","VIG major","VIG minor","Non-VIG major","Non-VIG minor","Unclassified","Total"];
type Grant = {grant:string;expires:number};

function request(token:string, endpoint:string, grant:string, body?:object) {
  return fetch("/api/deskflow/dar-"+endpoint, {
    method:body?"POST":"GET", cache:"no-store", keepalive:endpoint==="lock",
    headers:{"Content-Type":"application/json",Authorization:"Bearer "+token,"X-DAR-Token":grant},
    body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)
  });
}
function message(e:unknown) {
  return e instanceof Error ? e.message : "Unable to open the register.";
}

export function DeskflowDar({token}:{token:string}) {
  const [access,setAccess]=useState<Grant|null>(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const mounted=useRef(false);
  const current=useRef("");
  function lock(reason="") {
    const grant=current.current;
    current.current="";
    if(grant) void request(token,"lock",grant,{}).catch(()=>{});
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
      if(current.current) void request(token,"lock",current.current,{}).catch(()=>{});
    };
  },[token]);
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
      const data=await deskflowResponse<Grant>(await request(token,"unlock","",{password}),"Unlock failed.");
      if(!mounted.current){void request(token,"lock",data.grant,{}).catch(()=>{});return;}
      current.current=data.grant;
      setAccess(data);
    } catch(e){setError(message(e));} finally{setBusy(false);}
  }
  if(access)return <Workspace token={token} grant={access.grant} lock={lock}/>;
  return <form onSubmit={unlock} className={panel+" mx-auto mt-16 max-w-sm space-y-4 p-6"}>
    <LockKeyhole className="text-emerald-700"/>
    <h2 className="text-lg font-bold">Unlock DAR</h2>
    <p className="text-sm text-slate-600">Personnel records require separate access. DAR locks after 15 minutes or when you leave this workspace.</p>
    <label className="block text-sm">DAR password<input type="password" name="password" required maxLength={256} autoComplete="off" className={input+" mt-2 w-full"}/></label>
    <button disabled={busy} className={primary+" w-full"}>Unlock DAR</button>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  </form>;
}

function Workspace({token,grant,lock}:{token:string;grant:string;lock:(reason?:string)=>void}){
  const [data,setData]=useState<Register|null>(null);
  const [page,setPage]=useState(0);
  const [query,setQuery]=useState("");
  const [type,setType]=useState("");
  const [draft,setDraft]=useState<DarCase|null>(null);
  const [pending,setPending]=useState<DarCase[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function sync(changes?:DarCase[]){
    setBusy(true);setError("");
    try {
      const response=await request(token,"cases",grant,changes?{version:data?.version,cases:changes}:undefined);
      if([401,403].includes(response.status)){lock("Access expired. Unlock again.");return;}
      const updated=await deskflowResponse<Register>(response,"Could not load DAR.");
      setData(updated);setDraft(null);setPending([]);
      if(changes)navigate(0);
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
  function navigate(i:number){setPage(i);setQuery("");setType("");}
  const cases=data?.cases??[];
  const groups=[cases,cases.filter(c=>!closed(c)),cases.filter(closed)];
  const visible=(groups[page]??[]).filter(c=>(!type||c.fields[4].toLowerCase()===type.toLowerCase())&&
    c.fields.some(v=>v.toLowerCase().includes(query.trim().toLowerCase())));
  const summary=page===3;
  return <div className="grid min-w-0 gap-5 lg:grid-cols-[185px_minmax(0,1fr)]">
    <aside className="print:hidden">
      <nav aria-label="DAR" className="flex flex-wrap gap-1 lg:grid">
        {sections.map((name,i)=><button key={name} onClick={()=>navigate(i)} aria-current={i===page?"page":undefined}
          className={"flex items-center justify-between gap-2 text-left "+(i===page?primary:button)}>
          {name}<span>{data&&groups[i]?.length}</span></button>)}
      </nav>
      <button onClick={()=>lock()} className={button+" mt-4 flex items-center gap-2"}><LockKeyhole size={15}/>Lock DAR</button>
    </aside>
    <section className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">DAR · {sections[page]}</h2>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button className={button} disabled={busy} onClick={()=>void sync()}>Reload</button>
          {summary?<button className={button} onClick={()=>window.print()}>Print summary</button>:<>
            <label className={button+" relative cursor-pointer focus-within:ring-2"}>Import workbook
              <input type="file" accept=".xlsx" disabled={!data||busy} className="absolute inset-0 w-full cursor-pointer opacity-0"
                onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void preview(file);}}/>
            </label>
            <button className={primary+" flex items-center gap-1"} disabled={!data||busy} onClick={()=>{setError("");setDraft(blank());}}><Plus size={16}/>New case</button>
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
      {data&&<div className={panel+" overflow-x-auto"}>
        {!summary&&<div className="flex flex-wrap items-center gap-2 p-4">
          <input type="search" aria-label="Search cases" placeholder="Search file, employee, station or status" value={query} onChange={e=>setQuery(e.target.value)} className={input+" flex-1"}/>
          <select className={input} aria-label="Charge type" value={type} onChange={e=>setType(e.target.value)}><option value="">All types</option><option>Major</option><option>Minor</option></select>
        </div>}
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-600"><tr>{(summary?summaryHeaders:["File no.","Employee","Station","Charge","Category","Current status","Next action"]).map(h=><th className="px-3 py-3" key={h}>{h}</th>)}</tr></thead>
          <tbody>{summary?summarize(cases.map(c=>c.fields)).map((row,i)=><tr key={i} className="border-t last:font-bold">{row.map((v,j)=><td key={j} className="p-3">{v}</td>)}</tr>):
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
        {summary&&<p className="p-4 text-xs text-slate-600">All recorded cases. Unclassified means the vigilance category or charge type is missing or unrecognised.</p>}
      </div>}
    </section>
    {draft&&<CasePanel initial={draft} busy={busy} error={error} onClose={()=>{setDraft(null);setError("");}} save={row=>void sync([row])}/>}
  </div>;
}

function CasePanel({initial,busy,error,onClose,save}:{initial:DarCase;busy:boolean;error:string;onClose:()=>void;save:(row:DarCase)=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [row,setRow]=useState(initial);
  const [editing,edit]=useState(!initial.id);
  useEffect(()=>{dialog.current?.showModal();},[]);
  const fields=row.fields;
  const order=[5,6,7,9,8,10,0,1,2,3,4,11,12,13,14,15,16,17,18,19,20,21,22];
  return <dialog ref={dialog} aria-label="DAR case details" onCancel={e=>{e.preventDefault();if(!busy)onClose();}}
    className="fixed inset-y-0 ml-auto mr-0 h-dvh max-h-none w-full max-w-lg overflow-y-auto bg-white text-slate-900 shadow-xl backdrop:bg-slate-900/40">
    <form autoComplete="off" onSubmit={e=>{e.preventDefault();if(editing&&!busy)save(row);}}>
      <div className="sticky top-0 flex items-center justify-between border-b bg-white p-5">
        <h2 className="text-lg font-bold">{initial.id?initial.fields[5]:"New DAR case"}</h2>
        <button type="button" disabled={busy} aria-label="Close case" onClick={onClose}><X/></button>
      </div>
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        {order.map(i=>{
          const options=i===3?["VIG","Non Vig"]:i===4?["Major","Minor"]:null;
          const required=[5,6].includes(i)||(!row.id&&[3,4,19].includes(i));
          const change=(v:string)=>setRow({...row,fields:fields.map((f,j)=>i===j?v:f)});
          const props={className:input+" w-full",value:fields[i],required,disabled:busy};
          return <label key={i} className={[11,19,20].includes(i)?"sm:col-span-2":""}>
            <span className="mb-1 block text-xs text-slate-500">{labels[i]}{editing&&required?" *":""}</span>
            {!editing||i===22?<span className="block whitespace-pre-wrap break-words text-sm font-medium">{fields[i]||"—"}</span>:
              options?<select {...props} onChange={e=>change(e.target.value)}><option value="">Select…</option>{Array.from(new Set([...options,fields[i]])).filter(Boolean).map(v=><option key={v}>{v}</option>)}</select>:
              [11,20].includes(i)?<textarea {...props} rows={3} onChange={e=>change(e.target.value)}/>:
              <input {...props} list={i===19?"dar-status":undefined} onChange={e=>change(e.target.value)}/>}
          </label>;
        })}
        <datalist id="dar-status">{statuses.map(s=><option key={s} value={s}/>)}</datalist>
        <label><span className="block text-xs text-slate-500">Next action</span>{editing?<input className={input+" w-full"} value={row.action} onChange={e=>setRow({...row,action:e.target.value})}/>:row.action||"—"}</label>
        <label><span className="block text-xs text-slate-500">Due date</span>{editing?<input className={input+" w-full"} type="date" value={row.due} onChange={e=>setRow({...row,due:e.target.value})}/>:row.due||"—"}</label>
        {row.id&&<div className="border-t pt-4 sm:col-span-2"><h3 className="font-semibold">Status history</h3>
          {row.history.map(h=><p className="mt-2 text-sm" key={h.at}>{new Date(h.at).toLocaleString("en-IN")} · {h.status||"Status not recorded"}</p>)}
        </div>}
      </div>
      <div className="sticky bottom-0 border-t bg-white p-4">
        {error&&<p role="alert" className="mb-2 text-sm text-red-700">{error}</p>}
        {editing?<button key="save" disabled={busy} className={primary}>Save case</button>:
          <button key="edit" type="button" className={primary} onClick={()=>edit(true)}>Edit case</button>}
      </div>
    </form>
  </dialog>;
}
