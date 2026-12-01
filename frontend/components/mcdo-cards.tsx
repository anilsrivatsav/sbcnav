import type {ReactNode} from "react";
import type {LucideIcon} from "lucide-react";

const accents = {
  indigo: "from-indigo-500 to-indigo-700 shadow-indigo-700/25",
  teal: "from-teal-500 to-teal-700 shadow-teal-700/25",
  blue: "from-sky-600 to-indigo-700 shadow-sky-700/25",
  slate: "from-slate-600 to-slate-800 shadow-slate-800/25",
};

export const mcdoCard = "min-w-0 rounded-2xl border border-line bg-surface shadow-[0_4px_20px_-14px_rgba(15,23,42,.45)]";

export function McdoIcon({icon: Icon, accent, compact = false}: {
  icon: LucideIcon; accent: keyof typeof accents; compact?: boolean;
}) {
  return <span className={`grid shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white shadow-lg ${accents[accent]} ${compact ? "h-9 w-9" : "h-12 w-12"}`}>
    <Icon aria-hidden="true" size={compact ? 17 : 22} strokeWidth={1.8}/>
  </span>;
}

export function McdoMetric({icon, accent, label, value, detail, wide = false}: {
  icon: LucideIcon; accent: keyof typeof accents; label: string; value: string; detail: string; wide?: boolean;
}) {
  return <div className={`${mcdoCard} p-3 sm:p-5 ${wide?"col-span-2 sm:col-span-1":""}`}>
    <div className={`flex gap-2.5 sm:items-center sm:gap-4 ${wide?"items-center":"flex-col sm:flex-row"}`}>
      <McdoIcon icon={icon} accent={accent} compact/>
      <div className="min-w-0">
        <dt className="text-xs font-semibold text-muted">{label}</dt>
        <dd className="mt-0.5 text-base font-extrabold leading-tight tracking-tight text-ink sm:text-2xl">{value}</dd>
      </div>
    </div>
    <dd className="mt-3 hidden border-t border-line pt-3 text-xs text-muted sm:block">{detail}</dd>
  </div>;
}

export function McdoWorkspace({icon, accent, title, detail, children}: {
  icon: LucideIcon; accent: keyof typeof accents; title: string; detail: string; children: ReactNode;
}) {
  return <section className={mcdoCard}>
    <header className="flex items-center gap-4 border-b border-line px-4 py-4 sm:px-6">
      <McdoIcon icon={icon} accent={accent}/>
      <div className="min-w-0">
        <h2 className="text-lg font-extrabold tracking-tight text-ink">{title}</h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{detail}</p>
      </div>
    </header>
    <div className="px-4 py-5 sm:px-6">{children}</div>
  </section>;
}
