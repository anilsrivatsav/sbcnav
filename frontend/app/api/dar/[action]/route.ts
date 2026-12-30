import {NextRequest,NextResponse} from "next/server";

export const dynamic="force-dynamic";

async function proxy(request:NextRequest,{params}:{params:Promise<{action:string}>}){
  const {action}=await params;
  if(!["unlock","lock","cases"].includes(action)||(request.method==="GET"&&action!=="cases"))
    return NextResponse.json({error:"Unknown route"},{status:404});
  if(request.method==="POST"&&request.headers.get("origin")!==new URL(request.url).origin)
    return NextResponse.json({error:"Untrusted request"},{status:403});
  const body=request.method==="POST"?await request.text():undefined;
  if(body&&new TextEncoder().encode(body).length>2000000)
    return NextResponse.json({detail:"Import exceeds 2 MB."},{status:413});
  const base=process.env.DAR_API_URL||"https://sbcnav.137-23-58-53.sslip.io";
  try{
    const response=await fetch(base.replace(/\/$/,"")+"/api/dar/"+action,{
      method:request.method,cache:"no-store",signal:AbortSignal.timeout(20000),body,
      headers:{"Content-Type":"application/json","X-DAR-Token":request.headers.get("x-dar-token")||""}
    });
    return NextResponse.json(await response.json(),{status:response.status,headers:{"Cache-Control":"no-store, private"}});
  }catch{
    return NextResponse.json({detail:"DAR service unavailable."},{status:502});
  }
}
export const GET=proxy;
export const POST=proxy;
