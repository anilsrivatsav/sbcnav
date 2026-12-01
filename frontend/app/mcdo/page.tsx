import Link from "next/link";
import {ChevronRight,House} from "lucide-react";
import {Mcdo} from "../../components/mcdo";

export default function McdoPage() {
  return <main className="mx-auto max-w-7xl px-4 py-5 md:px-8 md:py-8">
    <header className="mb-4 border-b border-line pb-4 md:mb-5">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs font-semibold text-muted">
        <Link className="focus-ring inline-flex items-center gap-1.5 rounded-sm text-accentStrong hover:underline" href="/">
          <House aria-hidden="true" size={13}/>Rail Dashboard
        </Link>
        <ChevronRight aria-hidden="true" size={13}/>
        <span aria-current="page">MCDO</span>
      </nav>
      <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">Monthly Commercial Report</h1>
    </header>
    <Mcdo/>
  </main>;
}
