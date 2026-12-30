import Link from "next/link";
import {ArrowLeft,ShieldCheck} from "lucide-react";
import {DarRegister} from "../../components/dar-register";

export const metadata={title:"DAR | SBCNAV",robots:{index:false,follow:false}};
export default function DarPage(){
  return <main className="min-h-screen bg-[#f3f6f9] text-slate-900">
    <header className="bg-[#10293a] text-white print:hidden">
      <div className="mx-auto flex max-w-[1540px] items-center justify-between gap-3 px-4 py-4 md:px-8">
        <Link href="/" className="flex items-center gap-2 text-sm font-semibold"><ArrowLeft size={17}/>SBCNAV</Link>
        <span className="flex items-center gap-2 text-xs font-semibold text-teal-100"><ShieldCheck size={17}/>Restricted access</span>
      </div>
    </header>
    <div className="mx-auto max-w-[1540px] px-3 py-5 md:px-8 md:py-8"><DarRegister/></div>
  </main>;
}
