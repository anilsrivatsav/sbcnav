import {labels,summarize,type DarCase} from "./dar";

export async function exportRegister(format:"Excel"|"PDF",cases:DarCase[],section:string,headers:string[]){
  const date=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kolkata"}).format(new Date());
  const file="DAR_"+section.replaceAll(" ","_")+"_"+date.split("/").reverse().join("-");
  const summary=summarize(cases.map(c=>c.fields));
  const caption=`${section}   |   ${cases.length} cases   |   ${date}   |   Confidential`;
  if(format==="Excel"){
    const {default:ExcelJS}=await import("exceljs");
    const book=new ExcelJS.Workbook();
    function table(name:string,columns:string[],rows:(string|number)[][],widths:number[]){
      const sheet=book.addWorksheet(name,{views:[{state:"frozen",ySplit:3,xSplit:1}]});
      sheet.columns=widths.map(width=>({width}));
      sheet.addRow(["SBC Division    /    DAR    /    "+name]);
      sheet.addRow([caption]);
      sheet.mergeCells(1,1,1,columns.length);
      sheet.mergeCells(2,1,2,columns.length);
      sheet.addRow(columns);
      sheet.addRows(rows);
      sheet.eachRow((row,i)=>{
        const total=name==="DPO summary"&&i===rows.length+3;
        let lines=1;
        row.eachCell((cell,j)=>{
          if(i>2)lines=Math.max(lines,String(cell.value).split("\n").reduce((n,line)=>n+Math.max(1,Math.ceil(line.length/(widths[j-1]-3))),0));
          cell.alignment={vertical:"middle",wrapText:true};
          cell.font={name:"Calibri",size:i===1?15:11,bold:i===1||i===3||total,color:{argb:i===1||i===3?"FFFFFFFF":"FF123346"}};
          cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:i===1?"FF10293A":i===3?"FF08766D":total?"FFCBF1E9":i%2?"FFF0F6F8":"FFFFFFFF"}};
        });
        row.height=i===1?34:i===3?38:Math.min(400,lines*16+10);
      });
      if(name==="Cases")sheet.autoFilter="A3:Y3";
    }
    const indices=[5,6,7,9,13,19,3,4,0,1,2,8,10,11,12,14,15,16,17,18,20,21,22];
    table("Cases",[...indices.map(i=>labels[i]),"Next action","Due date"],
      cases.map(c=>[...indices.map(i=>c.fields[i]),c.action,c.due]),
      [38,28,18,14,24,36,15,16,13,20,18,20,18,55,20,20,20,24,22,22,48,20,19,35,17]);
    table("DPO summary",headers,summary,[52,15,15,19,19,19,13]);
    const url=URL.createObjectURL(new Blob([await book.xlsx.writeBuffer()],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
    const link=document.createElement("a");
    link.href=url;link.download=file+".xlsx";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
    return;
  }
  const [{jsPDF},{autoTable}]=await Promise.all([import("jspdf"),import("jspdf-autotable")]);
  const doc=new jsPDF({orientation:"landscape",unit:"mm",format:"a4"});
  const common={
    margin:{top:29,bottom:15,left:12,right:12},
    styles:{fontSize:9,cellPadding:2.5,textColor:"#10293a"},
    headStyles:{fillColor:"#08766d",textColor:"#ffffff"},
    alternateRowStyles:{fillColor:"#eff6f8"}
  };
  autoTable(doc,{...common,head:[headers],body:summary.slice(0,-1),foot:[summary.at(-1)],showFoot:"lastPage",
    footStyles:{fillColor:"#10293a"},columnStyles:{0:{cellWidth:85}}});
  const summaryPages=doc.getNumberOfPages();
  doc.addPage();
  autoTable(doc,{...common,head:[["File no.","Employee / designation","Station","Vigilance / charge","Authority","Current status","Next action / due"]],
    body:cases.map(({fields:f,action,due})=>[f[5],[f[6],f[7]].join("\n"),f[9],[f[3],f[4]].join("\n"),f[13],f[19]||"Status not recorded",[action,due].join("\n")].map(v=>v.trim()||"-")),
    rowPageBreak:"avoid",columnStyles:{0:{cellWidth:49},1:{cellWidth:44},2:{cellWidth:20},3:{cellWidth:27},4:{cellWidth:25},5:{cellWidth:60},6:{cellWidth:48}}});
  const pages=doc.getNumberOfPages();
  for(let n=1;n<=pages;n++){
    doc.setPage(n);
    doc.setFont("helvetica","bold").setFontSize(16).setTextColor("#10293a").text("SBC Division   /   DAR   /   "+(n<=summaryPages?"DPO summary":"Case register"),12,14);
    doc.setFont("helvetica","normal").setFontSize(10).text(caption,12,22);
    doc.setFontSize(9).text("Confidential personnel records",12,203).text(n+" / "+pages,285,203,{align:"right"});
  }
  doc.save(file+".pdf");
}
