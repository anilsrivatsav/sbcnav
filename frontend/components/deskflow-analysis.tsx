"use client";

import {useEffect,useMemo,useState} from "react";
import {DeskflowReview,type ReviewLot} from "./deskflow-review";
import {useAuctionLots} from "./deskflow-auction-lots";
import {buildLotRows,indexHistory,LotCard} from "./deskflow-lot-tables";

export type Scope={areas:number[];parcel_types:string[];train:string;station?:string;parking?:boolean;scope_conflict?:boolean;description:string};
type Working={id:string;lot:string;date:string;description:string;category:string;catalogue:string;rate_unit:string;value:number|null;justification:string;formula:string;file:string;sheet:string;row:number;cell:string;scope:Scope};
type Event={date:string;lot:string;catalogue:string;description:string;category:string;outcome:string;bid_rate?:string|number;bid_value?:string|number;rate_unit?:string;awardee?:string;source?:string;bid_source?:string;bid_details_unavailable?:string;scope:Scope};
type Scheduled={date:string;lot:string;catalogue:string;description:string;category:string;rate_unit?:string;status:string;source?:string;scope:Scope};
type Contract={number:string;lot:string;date:string;contractor:string;start:string;end:string;status:string;fields:Record<string,string>;source:string;captured_at:string;detail_issue?:string;listing_fresh:boolean;reviewed_evidence?:boolean};
type Reference={id:string;file:string;sheet:string;row:number;date?:string;values:Record<string,string>;formulas:Record<string,string>};
export type Asset={id:string;lot:string;description:string;category:string;events:Event[];workings:Working[];contracts:Contract[];scheduled:Scheduled[];references?:Reference[];scope?:Scope;search:string};
export type AnalysisLibrary={assets:Asset[];coverage:{history:{to_date?:string;verified_at?:string};contracts:{collected_at?:string;complete?:boolean;warnings?:string[]};agreement_count:number}};
type Packed={revision:string;encoding:string;data:string};
export type CurrentLot=ReviewLot&{key:string;asset:string;lot:string;date:string;catalogue:string;category:string;subcategory?:string;station?:string;train?:string;auctionSchedule?:{date:string}|null;details:string;value:number|string|null;justification:string;rule:string;calculation_notes?:string;workbook_source?:{value:number|null;notes:string;file:string;sheet:string;row:number};verification?:{checks:{code:string;state:string;message:string}[]}};
const code=(s:string)=>s.toUpperCase().replace(/[^A-Z0-9]/g,"");
const date=(s?:string)=>!s?"Date not recorded":/^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(0,10).split("-").reverse().join("-"):s;
const money=(v?:string|number|null)=>v==null||v===""?"Value not recorded":Number.isFinite(Number(String(v).replaceAll(",","")))?`₹${Number(String(v).replaceAll(",","")).toLocaleString("en-IN",{maximumFractionDigits:2})}`:String(v);
const clean=(s?:string)=>String(s||"").replace(/\bRP\b/g,"proposed value");
const panel="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6";
function Source({url,label="IREPS source"}:{url?:string;label?:string}){try{const u=new URL(url||"");if(u.protocol!=="https:"||!["ireps.gov.in","www.ireps.gov.in"].includes(u.hostname))return null;return <a href={u.href} target="_blank" rel="noreferrer" className="text-xs text-emerald-800 underline">{label}</a>;}catch{return null;}}

export function compareScope(current?:Scope,previous?:Scope){
  if(!current||!previous)return {same:false,label:"Scope details need checking"};
  if(current.scope_conflict||previous.scope_conflict)return {same:false,label:"Compartment descriptions conflict — verify FSLR / RSLR / VP"};
  if(current.parcel_types.length&&previous.parcel_types.length&&current.parcel_types.join()!==previous.parcel_types.join())return {same:false,label:`Different compartment: ${previous.parcel_types.join(" / ")} → ${current.parcel_types.join(" / ")}`};
  if(current.areas.length&&previous.areas.length&&current.areas.join()!==previous.areas.join())return {same:false,label:`Area changed: ${previous.areas.join(" + ")} → ${current.areas.join(" + ")} m²`};
  if(code(current.description)&&code(current.description)===code(previous.description))return {same:true,label:"Description and recorded scope match"};
  return {same:false,label:current.areas.length&&previous.areas.length?"Same recorded area; location and scope need comparison":"Description differs or area is unstated; check exact scope"};
}
function scopeText(s?:Scope){return [s?.parcel_types.join(" / "),s?.areas.length?`${s.areas.join(" + ")} m²`:"",s?.train?`Train ${s.train}`:""].filter(Boolean).join(" · ");}

export function DeskflowAnalysis({packed,lots,reviewFilter,token,disabled,onChanged}:{packed?:Packed;lots:CurrentLot[];reviewFilter:string;token:string;disabled:boolean;onChanged:()=>void}){
  const [library,setLibrary]=useState<AnalysisLibrary>();
  const [loadError,setLoadError]=useState("");
  const upcoming=useAuctionLots(token);
  const archived=useAuctionLots(token,true);

  useEffect(()=>{
    if(!packed)return;
    let active=true;
    setLoadError("");
    void(async()=>{
      if(packed.encoding!=="deflate-base64")throw Error("Unsupported evidence library format.");
      const bytes=Uint8Array.from(atob(packed.data),c=>c.charCodeAt(0));
      const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
      const data=JSON.parse(await new Response(stream).text()) as AnalysisLibrary;
      if(!Array.isArray(data.assets))throw Error("Asset evidence did not load correctly.");
      if(active)setLibrary(data);
    })().catch(error=>{if(active)setLoadError(String(error.message||error));});
    return()=>{active=false;};
  },[packed?.revision]); // Decode only a changed source snapshot.

  const today=new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Kolkata"});
  const assets=useMemo(()=>new Map(library?.assets.map(asset=>[asset.id,asset])),[library]);
  const rows=useMemo(()=>buildLotRows(library?.assets||[],lots,upcoming.data?.lots,archived.data?.lots||[],today),
    [library,lots,upcoming.data?.lots,archived.data?.lots,today]);
  const history=useMemo(()=>indexHistory(rows.past),[rows.past]);

  const renderEvidence:Parameters<typeof LotCard>[0]["renderEvidence"]=row=>{
    const asset=assets.get(row.assetId);
    const context=asset||{id:row.assetId,lot:row.lot,description:row.description||"",category:row.category,
      events:[],workings:[],contracts:[],scheduled:[],search:""};
    return <>
      {Boolean(row.schedule?.reasons.length)&&<ul className="mb-3 list-disc space-y-1 rounded-lg bg-amber-50 py-3 pl-7 pr-3 text-sm text-amber-900">
        {row.schedule?.reasons.map(reason=><li key={reason}>{reason}</li>)}
      </ul>}
      {Boolean(row.schedule?.events?.length)&&<details className="mb-3 rounded-lg border border-slate-200 bg-white p-3 text-sm">
        <summary className="cursor-pointer font-semibold">Schedule and review activity</summary>
        <ul className="mt-2 space-y-2">{row.schedule?.events?.slice().reverse().map((event,index)=><li key={index}>
          {date(event.at)} · {event.kind==="schedule" ? `Schedule recorded for ${date(event.data.start)}` :
            `Review recorded${event.data.proposal?.status ? ` · ${event.data.proposal.status.replaceAll("_"," ")}` : ""}`}
        </li>)}</ul>
      </details>}
      <AssetPanel asset={context} current={row.current} token={token} disabled={disabled} onChanged={onChanged}/>
    </>;
  };

  return <div className="space-y-4">
    <LotCard title="Upcoming lots" rows={rows.upcoming} index={history} filter={reviewFilter}
      pending={!upcoming.data&&!upcoming.error} error={upcoming.error}
      empty={upcoming.data?.checked_at?"No upcoming lots in the latest IREPS schedule.":"Update from IREPS to load upcoming lots."} renderEvidence={renderEvidence}/>
    <LotCard title="Old data" rows={rows.past} index={history} pending={(!archived.data&&!archived.error)||Boolean(packed&&!library&&!loadError)}
      error={[archived.error,loadError&&`Workbook and IREPS evidence could not be opened. ${loadError}`].filter(Boolean).join(" ")}
      empty="No old lots or workbook records are available." renderEvidence={renderEvidence}/>
  </div>;
}

function AssetPanel({asset:a,current:l,token,disabled,onChanged}:{asset:Asset;current?:CurrentLot;token:string;disabled:boolean;onChanged:()=>void}){
  const today=new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Kolkata"});
  const [expanded,setExpanded]=useState(false);
  const anchor=l?.date?.slice(0,10)||today;
  const currentRows=a.workings.filter(w=>w.catalogue&&w.catalogue===l?.catalogue&&w.date===l?.date.slice(0,10));
  const currentWorking=currentRows.length===1?currentRows[0]:undefined;
  const prior=a.workings.filter(w=>w.date<anchor).sort((x,y)=>y.date.localeCompare(x.date));
  const previous=prior.find(w=>w.value!=null);
  const saved=currentWorking?.value??l?.workbook_source?.value??l?.value;
  const generated=l?.proposal?.value;
  const differs=saved!=null&&generated!=null&&Math.abs(Number(saved)-Number(generated))>.005;
  const last=a.events[0];const next=[...a.scheduled].filter(s=>s.date>=today).sort((x,y)=>x.date.localeCompare(y.date))[0];
  const entries=[...a.events.map(e=>({date:e.date,event:e,working:undefined as Working|undefined})),...a.workings.filter(w=>!a.events.some(e=>e.date===w.date&&e.catalogue&&e.catalogue===w.catalogue&&code(e.lot)===code(w.lot))).map(w=>({date:w.date,event:undefined as Event|undefined,working:w}))].sort((x,y)=>y.date.localeCompare(x.date));
  return <article aria-label={`Asset ${a.lot} analysis`} className="min-w-0 space-y-4">
    <header className={panel}><p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">{a.category}</p><h2 className="mt-2 break-words text-xl font-bold">{a.lot}</h2><p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-700">{a.description}</p><p className="mt-3 text-sm font-semibold text-emerald-800">{scopeText(a.scope)}</p>{a.scope?.scope_conflict&&<p className="mt-2 text-sm text-red-800">Source descriptions identify different compartment types. Compare the original descriptions before using any rate.</p>}</header>
    <section className="grid gap-3 sm:grid-cols-2" aria-label="At a glance">
      <Metric label="Latest auction outcome" value={last?`${last.outcome} · ${date(last.date)}`:"No direct auction outcome captured for this code"} detail={last?.catalogue}/>
      <Metric label="Next announced auction" value={next?date(next.date):"No future auction in the captured schedule"} detail={next?`${next.catalogue} · ${clean(next.status)}`:"Schedule capture may need refreshing after a new announcement."}/>
      <Metric label="Previous proposed value · dated workbook" value={previous?money(previous.value):"See dated workbook workings below"} detail={previous?`${date(previous.date)} · ${previous.cell} · ${compareScope(a.scope,previous.scope).label}`:"All saved workings remain in the dated history below."}/>
      <Metric label="Contract evidence" value={a.contracts.length?`${a.contracts.length} contract${a.contracts.length===1?"":"s"} linked by exact asset code`:"No contract listing linked to this code"} detail={a.contracts.length?"Status, dates and agreement rate are shown below.":"This does not establish that there was no previous contract."}/>
    </section>
    {(l||currentWorking)&&<section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 sm:p-6"><p className="text-sm font-semibold text-emerald-900">Current proposed value · saved workbook</p><p className="mt-2 text-3xl font-bold tabular-nums">{saved==null?"No saved value in this row":money(saved)}</p><p className="mt-1 text-xs text-emerald-800">{currentWorking?.rate_unit||l?.rate_unit} · {date(l?.date)} · {l?.catalogue}</p>{currentWorking&&<p className="mt-2 text-xs">{currentWorking.file} · {currentWorking.sheet}!{currentWorking.cell}</p>}
      <p className="mt-4 whitespace-pre-line text-sm leading-7">{clean(currentWorking?.justification||l?.workbook_source?.notes||l?.justification)||"The saved row has no justification. Its value is retained above."}</p>{currentWorking?.formula&&<p className="mt-3 break-words font-mono text-sm">Saved working: ={currentWorking.formula.replace(/^=/,"")}</p>}
      {differs&&<p role="alert" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Calculation conflict: the workbook has {money(saved)}, while the app calculates {money(generated)}. The workbook value is retained. Compare the dated baseline, contract status and rule below before replacing it.</p>}
      {l?.proposal&&<details className="mt-4 text-sm"><summary className="cursor-pointer font-semibold">Calculation, rule and evidence checks</summary><p className="mt-3">Calculated proposal: {generated==null?"Not calculated — see exact checks below":money(generated)} · {clean(l.rule)}</p>{l.proposal.base&&<p>Base {money(l.proposal.base)} × factor {l.proposal.factor}</p>}<p className="mt-2 whitespace-pre-line leading-6">{clean(l.calculation_notes||l.proposal.justification)}</p><ul className="mt-3 space-y-2">{l.verification?.checks.filter(c=>c.state!=="pass").map(c=><li key={c.code} className="text-amber-900">{clean(c.message)}</li>)}</ul><DeskflowReview lot={l} token={token} disabled={disabled} onChanged={onChanged}/></details>}
    </section>}
    {!!a.references?.length&&<section className={panel}><h3 className="text-lg font-bold">Additional workbook evidence</h3><p className="mt-1 text-xs leading-5 text-slate-500">Original cells from earlier sheets, including working notes. Train-only or station-only rows retain their uncertain scope; their numbers are not treated as verified rates.</p><div className="mt-4 space-y-3">{a.references.slice(0,20).map(r=><details key={r.id} open={a.references?.length===1} className="rounded-xl border border-slate-200 bg-slate-50 p-4"><summary className="cursor-pointer text-sm font-semibold">{r.date?`${date(r.date)} · `:""}{r.sheet} · row {r.row}</summary><p className="mt-3 text-xs text-slate-500">{r.file}</p><dl className="mt-3 space-y-2">{Object.entries(r.values).map(([col,value])=><div key={col} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-2 text-sm"><dt className="text-xs font-semibold text-slate-500">{col}{r.row}</dt><dd className="whitespace-pre-line break-words leading-6">{clean(value)}{r.formulas[col]&&<span className="mt-1 block font-mono text-xs text-slate-500">={r.formulas[col].replace(/^=/,"")}</span>}</dd></div>)}</dl></details>)}</div></section>}
    <section className={panel}><h3 className="text-lg font-bold">Contracts · status, dates and LAR</h3><p className="mt-1 text-xs leading-5 text-slate-500">Scheduled expiry and an actual closure decision are shown separately. An auction bid value is never substituted for the agreement rate.</p><div className="mt-4 space-y-3">{a.contracts.length?a.contracts.map(c=><ContractCard key={c.number} contract={c}/>):<p className="text-sm text-slate-600">The captured contract listings have no exact asset-code match. Earlier auction results and workbook evidence are still shown below; check related lot codes for renamed assets.</p>}</div></section>
    <section className={panel}><h3 className="text-lg font-bold">Complete dated history</h3><p className="mt-1 text-xs text-slate-500">{a.events.length} IREPS outcomes · {a.workings.length} workbook workings. Each source keeps its own date, scope and value.</p><ol className="mt-5 space-y-4">{entries.slice(0,expanded?entries.length:12).map((entry,index)=>{
      const e=entry.event;const matches=e?a.workings.filter(w=>w.date===e.date&&e.catalogue&&w.catalogue===e.catalogue&&code(w.lot)===code(e.lot)):entry.working?[entry.working]:[];
      const scope=compareScope(a.scope,e?.scope||entry.working?.scope);
      return <li key={`${entry.date}-${e?.catalogue||entry.working?.id}-${index}`} className="rounded-xl border border-slate-200 bg-slate-50 p-4"><div className="flex flex-wrap justify-between gap-2"><h4 className="font-bold">{date(entry.date)}</h4><span className={`rounded-full px-3 py-1 text-xs font-semibold ${e?.outcome==="Sold"?"bg-emerald-100 text-emerald-900":e?.outcome==="No Bids"?"bg-amber-100 text-amber-900":"bg-slate-200 text-slate-700"}`}>{e?.outcome||"Workbook working"}</span></div><p className="mt-1 break-words text-xs text-slate-500">{e?.catalogue||entry.working?.catalogue} · {e?.lot||entry.working?.lot}</p><p className="mt-3 text-sm leading-6">{e?.description||entry.working?.description}</p><p className={`mt-2 text-xs font-semibold ${scope.same?"text-emerald-800":"text-amber-900"}`}>{scope.label}{scopeText(e?.scope||entry.working?.scope)?` · ${scopeText(e?.scope||entry.working?.scope)}`:""}</p>
        {e?.bid_rate!=null&&e.bid_rate!==""&&<p className="mt-3 text-sm"><b>Displayed bid rate:</b> {money(e.bid_rate)} {e.rate_unit} <span className="block text-xs text-slate-500">Agreement LAR is confirmed separately in the contract evidence.</span></p>}{e?.awardee&&<p className="mt-1 text-sm">Awardee: {e.awardee}</p>}{e?.bid_value&&!e.bid_rate&&<p className="mt-2 text-sm">Bid value: {money(e.bid_value)}. The source viewer does not expose a separate comparable bid rate.</p>}{e?.outcome==="Sold"&&!e.bid_rate&&<p className="mt-2 text-xs text-amber-900">Sold outcome is captured; a separate bid rate has not been established from this viewer.</p>}
        {matches.map(w=><div key={w.id} className="mt-3 border-t border-slate-200 pt-3 text-sm"><p><b>{w.date>=today?"Proposed value":"Previous proposed value"}:</b> {money(w.value)} {w.rate_unit}</p>{w.formula&&<p className="mt-1 break-words font-mono text-xs">Working: ={w.formula.replace(/^=/,"")}</p>}<p className="mt-2 whitespace-pre-line leading-6">{clean(w.justification)||"This workbook row contains no written justification."}</p><p className="mt-2 text-xs text-slate-500">{w.file} · {w.sheet}!{w.cell} · row {w.row}</p></div>)}
        <div className="mt-3 flex gap-4"><Source url={e?.source}/><Source url={e?.bid_source} label="Bid viewer"/></div>
      </li>;
    })}</ol>{entries.length>12&&<button className="mt-4 text-sm font-semibold text-emerald-800 underline" onClick={()=>setExpanded(!expanded)}>{expanded?"Show recent history":`Show all ${entries.length} dated records`}</button>}{!entries.length&&<p className="mt-4 text-sm text-slate-500">No dated auction or workbook row is linked to this exact lot code.</p>}</section>
  </article>;
}
function Metric({label,value,detail}:{label:string;value:string;detail?:string}){return <div className="rounded-xl border border-slate-200 bg-white p-4"><h3 className="text-xs font-medium text-slate-500">{label}</h3><p className="mt-2 break-words text-sm font-bold leading-6">{value}</p>{detail&&<p className="mt-1 text-xs leading-5 text-slate-500">{detail}</p>}</div>;}
function ContractCard({contract:c}:{contract:Contract}){
  const f=c.fields;const actual=f.actual_closure_date_iso||f.actual_closure_date||f.closure_date||f.foreclosure_date;const lar=f.explicit_lar;const rate=f.agreement_rate;
  return <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm"><div className="flex flex-wrap justify-between gap-2"><h4 className="break-words font-semibold">{c.number}</h4><span className="font-semibold text-emerald-900">{c.status||"Status not stated"}</span></div><p className="mt-1 text-xs text-slate-500">{c.contractor} · award / contract date {date(c.date)}</p><dl className="mt-3 grid gap-3 sm:grid-cols-2"><div><dt className="text-xs text-slate-500">Contract start</dt><dd>{date(f.contract_start_iso||f.contract_start||c.start)}</dd></div><div><dt className="text-xs text-slate-500">Scheduled end / completing on</dt><dd>{date(f.planned_contract_end_iso||f.planned_contract_end||c.end)}</dd></div><div><dt className="text-xs text-slate-500">Actual closure / foreclosure</dt><dd>{actual?date(actual):/complet/i.test(c.status)?"Completed status recorded; actual completion date not separately captured":/cancel|foreclos/i.test(c.status)?"Cancellation recorded; decision date / reason still required":"No actual closure decision captured"}</dd></div><div><dt className="text-xs text-slate-500">{lar?"Explicit LAR":"Agreement rate"}</dt><dd className="font-semibold">{lar||rate?`${money(lar||rate)} ${f.rate_unit||"· rate unit not separately captured"}`:"Agreement rate has not yet been captured"}</dd></div></dl>{f.closure_reason&&<p className="mt-3">Closure reason: {f.closure_reason}</p>}{!c.listing_fresh&&!c.reviewed_evidence&&<p className="mt-3 text-xs text-amber-900">Earlier IREPS contract listing. The current contract refresh is incomplete.</p>}{c.detail_issue&&<p className="mt-2 text-xs text-amber-900">{c.detail_issue}</p>}<p className="mt-3 text-xs text-slate-500">Captured {date(c.captured_at)}</p><Source url={c.source}/></div>;
}
