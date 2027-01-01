import {type DarCase, closed, today} from "../lib/dar";
import {ArrowUpRight, CircleCheck, CircleDashed, Files, Timer} from "lucide-react";

export const missing="Not recorded";
export const dimensionNames:Record<number,string>={7:"Designation",3:"Vigilance",4:"Charge type",9:"Station",19:"Status",8:"Office / unit",13:"Authority",16:"Inquiry officer",1:"Source"};
export const value=(r:DarCase,i:number)=>r.fields[i]?.trim()||missing;
export function counts(rows:DarCase[],i:number){
  const grouped=new Map<string,number>();
  for(const r of rows){const name=value(r,i);grouped.set(name,(grouped.get(name)??0)+1);}
  return [...grouped.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
}
export function isOpen(c:DarCase){return !!c.fields[19]&&!closed(c)}
export function dueState(c:DarCase){
  if(closed(c))return "Closed";
  return !c.due?"No due date":c.due<today()?"Overdue":c.due===today()?"Due today":"Upcoming";
}
const card="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";
const chartColors=["#087f75","#4674ba","#d19135","#94a3b8","#7c66ad"];
const percent=(n:number,d:number)=>d?Math.round(n/d*100)+"%":"—";

export function DarAnalysis({rows,go,pick,deadline,review}:{review:()=>void;rows:DarCase[];go:(page:number)=>void;pick:(key:number,value:string)=>void;deadline:(v:string)=>void}){
  const open=rows.filter(isOpen).length,done=rows.filter(closed).length;
  const unknown=rows.length-open-done;
  const tiles=[
    {name:"Total cases",n:rows.length,page:1,icon:Files,color:"text-slate-700",hint:"In current selection"},
    {name:"Open",n:open,page:2,icon:Timer,color:"text-blue-700",hint:"Recorded active status"},
    {name:"Closed",n:done,page:3,icon:CircleCheck,color:"text-teal-700",hint:percent(done,rows.length)+" of all selected"},
    {name:"Status missing",n:unknown,page:4,icon:CircleDashed,color:"text-amber-700",hint:"No status recorded"}
  ];
  function bars(index:number,title:string,limit=6){
    const entries=counts(rows,index);
    return <section className={card}>
      <h3 className="font-bold">{title}</h3>
      <p className="mb-4 text-xs text-slate-500">{entries.length>limit?"Top "+limit+" of "+entries.length+" groups":"Share of selected cases"}</p>
      <div className="space-y-2">{entries.slice(0,limit).map(([label,n])=>
        <button key={label} className="block w-full rounded-lg p-1 text-left hover:bg-slate-50" onClick={()=>pick(index,label)}>
          <span className="mb-1 flex items-start gap-3 text-sm"><span className="flex-1 break-words">{label}</span><b>{n}</b><span className="w-10 text-right text-slate-500">{percent(n,rows.length)}</span></span>
          <span className="block h-1.5 overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full" style={{width:n/rows.length*100+"%",background:label===missing?"#d19135":index===9?"#4674ba":"#087f75"}}/></span>
        </button>
      )}</div>
    </section>;
  }
  const charge=counts(rows,4);
  let start=0;
  const gradient=charge.map(([,n],i)=>{
    const from=start;start+=100*n/rows.length;
    return chartColors[i%chartColors.length]+" "+from+"% "+start+"%";
  }).join(",");
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{tiles.map(t=>
      <button key={t.name} className={card+" group text-left transition hover:border-teal-500 hover:shadow-md"} onClick={()=>go(t.page)}>
        <span className={"flex items-center gap-2 text-xs font-semibold "+t.color}><t.icon size={17}/>{t.name}<ArrowUpRight className="ml-auto hidden text-slate-400 sm:block" size={15}/></span>
        <strong className="my-2 block text-3xl tracking-tight tabular-nums">{t.n}</strong>
        <span className="text-xs text-slate-500">{t.hint}</span>
      </button>
    )}</div>
    {rows.some(c=>!c.fields[19]&&c.fields[21])&&<button className="w-full rounded-xl border border-amber-200 bg-amber-50 p-4 text-left text-sm text-amber-950" onClick={review}>
      <strong>Review {rows.filter(c=>!c.fields[19]&&c.fields[21]).length} records</strong> with a penalty advice date and no current status. Confirm the outcome before counting these as closed.
    </button>}
    {!rows.length?<p className={card}>No matching records. Try clearing the filters.</p>:<>
      <div className="grid gap-4 xl:grid-cols-2">
        {bars(19,"Case status")}
        <section className={card}>
          <h3 className="font-bold">Charge type</h3>
          <p className="text-xs text-slate-500">Select a category to review its cases</p>
          <div className="my-6 flex flex-wrap items-center justify-center gap-6">
            <div className="grid h-36 w-36 place-items-center rounded-full" style={{background:"conic-gradient("+gradient+")"}}>
              <div className="grid h-28 w-28 place-content-center rounded-full bg-white text-center"><strong className="text-3xl">{rows.length}</strong><span className="text-xs text-slate-500">Cases</span></div>
            </div>
            <div className="min-w-40 flex-1">{charge.map(([label,n],i)=><button key={label} className="flex w-full items-center gap-2 rounded-lg px-2 py-3 text-sm hover:bg-slate-50" onClick={()=>pick(4,label)}>
              <span className="h-2.5 w-2.5 rounded-full" style={{background:chartColors[i%chartColors.length]}}/>{label}<b className="ml-auto">{n}</b><span className="w-10 text-right text-slate-500">{percent(n,rows.length)}</span>
            </button>)}</div>
          </div>
          <div className="flex flex-wrap gap-3 border-t pt-3 text-sm">{["Overdue","Due today","No due date"].map(label=>
            <button key={label} onClick={()=>deadline(label)} className="rounded-lg bg-slate-50 px-3 py-2 hover:bg-slate-100">{label} <b>{rows.filter(c=>dueState(c)===label).length}</b></button>)}</div>
          <p className="mt-2 text-xs text-slate-500">Due date counts exclude closed cases.</p>
        </section>
        {bars(9,"Cases by station")}{bars(8,"Cases by office or unit")}
        {bars(3,"Vigilance category")}{bars(1,"Case source")}
      </div>
    </>}
  </div>;
}
