'use client';

import { Fragment, useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import type { Asset, CurrentLot, Scope } from './deskflow-analysis';
import type { AuctionLot } from './deskflow-auction-lots';
import { labelTime } from '../lib/eauction-scheduler';

type Price = { value?: string | number | null; note?: string; unit?: string };
type LotRow = {
  id: string;
  assetId: string;
  lot: string;
  catalogue?: string;
  date?: string;
  time?: string;
  category: string;
  type?: string;
  description?: string;
  scope?: Scope;
  status?: string;
  upcoming?: boolean;
  saved?: Price;
  proposed?: Price;
  working?: Price;
  excelSource?: string;
  current?: CurrentLot;
  schedule?: AuctionLot;
};

const PAGE_SIZE = 15;
const RELATED_PAGE_SIZE = 3;
const NOTE_PREVIEW_LIMIT = 300;
const NUMBER = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const columns = ['Category', 'Type', 'Station / train', 'Lot / catalogue', 'Date / status', 'RP', 'Justification'];
const identity = (text = '') => text.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
const recorded = (value: Price['value']): value is string | number => value != null && String(value).trim() !== '';
const day = (value?: string) => /^\d{4}-\d{2}-\d{2}/.test(value || '') ? value!.slice(0, 10) : value || '';
const displayDate = (value?: string) => /^\d{4}-\d{2}-\d{2}$/.test(value || '')
  ? value!.split('-').reverse().join('-') : value || '—';

function amount(value: string | number) {
  const normalized = Number(String(value).replaceAll(',', ''));
  return Number.isFinite(normalized) ? NUMBER.format(normalized) : String(value);
}


// Keep punctuation in identifiers. An asset can have several auctions and rates.
const exactId = (s?: string) => String(s ?? '').trim().toUpperCase();
function auctionDay(value?: string) {
  const raw = String(value ?? '').trim();
  const match = raw.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
  return match ? [match[3], match[2], match[1]].join('-') : day(raw);
}

function excelKey(lot?: string, catalogue?: string, date?: string) {
  const dateKey = auctionDay(date);
  if (!exactId(lot) || !exactId(catalogue) || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return '';
  return JSON.stringify([exactId(lot), exactId(catalogue), dateKey]);
}

function excelPrices(assets: Asset[]) {
  const prices = new Map<string, Price | null>();
  for (const asset of assets) for (const w of asset.workings) {
    const key = excelKey(w.lot, w.catalogue, w.date);
    if (!key || !/^SBC-/i.test(w.catalogue.trim()) || !w.lot.includes('-')) continue;
    const valid = w.value != null && Number.isFinite(w.value) && w.value > 0 && exactId(w.rate_unit);
    // Duplicate identities require review even when the numbers happen to agree.
    prices.set(key, !prices.has(key) && valid
      ? { value: w.value, unit: w.rate_unit, note: w.justification } : null);
  }
  return prices;
}

export function buildLotRows(
  assets: Asset[], current: CurrentLot[], upcoming: AuctionLot[] | undefined, archived: AuctionLot[], today: string,
) {
  const rows = new Map<string, LotRow>();
  const excel = excelPrices(assets);
  const confirmed = new Map<string, string>();
  for (const a of assets) for (const event of a.events) {
    confirmed.set(excelKey(event.lot, event.catalogue, event.date), exactId(event.rate_unit));
  }
  for (const entry of current) {
    confirmed.set(excelKey(entry.lot, entry.catalogue, entry.date || entry.auctionSchedule?.date), exactId(entry.rate_unit));
  }
  const announced = new Set(upcoming);
  const upcomingByDay = new Map<string, LotRow[]>();

  function auctionRow(assetId: string, lot: string, catalogue: string, date: string, sourceId = '') {
    const id = JSON.stringify([assetId, catalogue.trim().toUpperCase(), date, catalogue && date ? '' : sourceId]);
    let row = rows.get(id);
    if (!row) {
      row = { id, assetId, lot, catalogue, date, category: '' };
      rows.set(id, row);
    }
    return row;
  }

  for (const scheduled of [...archived.filter(lot => !lot.current), ...announced]) {
    const date = day(scheduled.start);
    confirmed.set(excelKey(scheduled.lot, scheduled.catalogue, date), exactId(scheduled.review.rate_unit));
    const row = auctionRow(identity(scheduled.lot), scheduled.lot, scheduled.catalogue, date);
    row.category = scheduled.category;
    row.description = scheduled.description;
    row.status = scheduled.ireps_status || (scheduled.status === 'saved' ? 'Workbook verified' :
      scheduled.status === 'reviewed' ? 'Reviewed' : scheduled.status === 'ready' ? 'Ready for review' : scheduled.reasons[0]);
    row.time = scheduled.time_known === false ? '' : scheduled.start.slice(11, 16);
    row.upcoming = announced.has(scheduled);
    row.schedule = scheduled;
    row.saved = { value: scheduled.review.workbook?.value, note: scheduled.review.workbook?.notes, unit: scheduled.review.rate_unit };
    row.proposed = { value: scheduled.review.proposal?.value, note: scheduled.review.proposal?.justification, unit: scheduled.review.rate_unit };
  }

  for (const asset of assets) {
    for (const scheduled of asset.scheduled) {
      const date = day(scheduled.date);
      const row = auctionRow(asset.id, scheduled.lot, scheduled.catalogue, date, 'schedule');
      row.category ||= scheduled.category || asset.category;
      row.description ||= scheduled.description;
      row.status ||= scheduled.status;
      row.scope = scheduled.scope;
      row.upcoming ??= upcoming === undefined && date >= today;
    }
    for (const event of asset.events) {
      const row = auctionRow(asset.id, event.lot, event.catalogue, day(event.date), 'outcome');
      row.category ||= event.category || asset.category;
      row.description ||= event.description;
      row.scope = event.scope;
      row.status = event.outcome || row.status;
      row.upcoming = false;
    }
  }

  for (const lot of current) {
    const date = day(lot.date || lot.auctionSchedule?.date);
    const row = auctionRow(identity(lot.lot), lot.lot, lot.catalogue, date, lot.key);
    row.current = lot;
    row.category ||= lot.category;
    row.type = lot.subcategory;
    row.description ||= lot.asset || lot.details;
    row.status ||= lot.proposal?.status?.replaceAll('_', ' ');
    row.upcoming ??= upcoming === undefined && date >= today;
    row.saved = {
      value: lot.workbook_source?.value ?? row.saved?.value ?? (lot.proposal ? undefined : lot.value),
      note: lot.workbook_source?.notes || row.saved?.note || (lot.proposal ? undefined : lot.justification),
      unit: lot.rate_unit || row.saved?.unit,
    };
    if (lot.proposal && !row.schedule) {
      row.proposed = { value: lot.proposal.value, note: lot.proposal.justification, unit: lot.rate_unit };
    }
  }

  for (const row of rows.values()) {
    if (!row.upcoming) continue;
    const key = JSON.stringify([row.assetId, row.date]);
    const candidates = upcomingByDay.get(key) || [];
    candidates.push(row);
    upcomingByDay.set(key, candidates);
  }

  for (const asset of assets) {
    for (const working of asset.workings) {
      const date = day(working.date);
      const match = upcomingByDay.get(JSON.stringify([asset.id, date]));
      // Date-only workbook rows can be shown for a unique scheduled lot on that date.
      const uniqueWorking = !working.catalogue && match?.length === 1 &&
        asset.workings.filter(candidate => day(candidate.date) === date).length === 1;
      const row = uniqueWorking ? match[0] : auctionRow(asset.id, working.lot, working.catalogue, date, working.id);
      const target = row.working ? auctionRow(asset.id, working.lot, '', date, working.id) : row;
      target.catalogue ||= working.catalogue;
      target.category ||= working.category || asset.category;
      target.description ||= working.description;
      target.scope ||= working.scope;
      target.status ||= 'Workbook record';
      target.working = { value: working.value, note: working.justification, unit: working.rate_unit };
      const sourceKey = excelKey(working.lot, working.catalogue, date);
      if (excel.get(sourceKey) && confirmed.get(sourceKey) === exactId(working.rate_unit) &&
          exactId(target.lot) === exactId(working.lot) && exactId(target.catalogue) === exactId(working.catalogue)) {
        target.excelSource = 'Excel verified';
      }
    }
    for (const contract of asset.contracts) {
      const row = auctionRow(asset.id, contract.lot, '', day(contract.date), JSON.stringify(['contract', contract.number]));
      row.category = asset.category;
      row.description = asset.description;
      row.scope = asset.scope;
      const fields = contract.fields;
      const price = fields && excel.get(excelKey(fields.lot, fields.catalogue, fields.auction_date));
      if (price && contract.number && exactId(contract.lot) === exactId(fields.lot) &&
          exactId(price.unit) === exactId(fields.rate_unit)) {
        row.working = price;
        row.excelSource = 'Excel verified · Auction ' + displayDate(auctionDay(fields.auction_date));
        row.catalogue = fields.catalogue;
      }
      row.status = contract.status ? `Contract · ${contract.status}` : 'Contract';
    }
    for (const reference of asset.references || []) {
      const row = auctionRow(asset.id, asset.lot, '', day(reference.date), reference.id);
      row.category = asset.category;
      row.description = asset.id.startsWith('REF:') ? asset.description : Object.values(reference.values).join(' · ');
      row.scope = asset.scope;
      row.status = 'Workbook reference';
    }
  }

  const all = [...rows.values()].filter(row => row.upcoming || !row.date ||
    !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date < today || Boolean(row.schedule && !row.schedule.current) || row.status === "Workbook record");
  const past = all.filter(row => !row.upcoming).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return {
    upcoming: all.filter(row => row.upcoming).sort((a, b) => `${a.date}${a.time || ''}`.localeCompare(`${b.date}${b.time || ''}`)),
    past,
  };
}

function trainNumber(row: LotRow) {
  return row.current?.train || row.scope?.train ||
    row.lot.match(/(?:^|[^0-9])([1-9][0-9]{4})(?![0-9])/)?.[1] || '';
}

function stationName(row: LotRow) {
  return row.current?.station || row.scope?.station ||
    row.description?.match(/\b([A-Za-z][A-Za-z -]{1,30}) (?:railway )?station\b/i)?.[1] || '';
}

function location(row: LotRow) {
  return [stationName(row), trainNumber(row)].filter(Boolean).join(' / ');
}

function lotType(row: LotRow) {
  return row.scope?.parcel_types.join(' / ') || row.type ||
    (row.scope?.parking ? 'Parking' : '') ||
    row.description?.match(/\b(?:FSLR|RSLR|VP)\b/i)?.[0]?.toUpperCase() ||
    row.category.split(/\s+-\s+/, 2)[1] || '';
}

function relatedKeys(row: LotRow) {
  const train = trainNumber(row);
  const station = stationName(row);
  const category = identity(row.category.split(/\s+-\s+/, 1)[0]);
  const stem = row.lot.toUpperCase().replace(/[- ](?:20)?\d{2}(?:[- ]\d+)?$/, '').trim();
  return [
    `asset:${row.assetId}`,
    ...(train ? [`train:${train}:${category}`] : []),
    ...(station && (row.scope?.parking || /PARKING|PAYUSE/.test(category)) ? [`parking:${identity(station)}`] : []),
    ...(stem ? [`stem:${stem}`] : []),
  ];
}

export function indexHistory(rows: LotRow[]) {
  const indexed = new Map<string, LotRow[]>();
  for (const row of rows) {
    for (const key of relatedKeys(row)) {
      const matches = indexed.get(key) || [];
      matches.push(row);
      indexed.set(key, matches);
    }
  }
  return indexed;
}

const action = 'cursor-pointer rounded font-semibold text-emerald-800 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700';
const cell = 'border-b border-slate-200 px-3 py-3 align-top';

function shortNote(note?: string) {
  const text = note?.split(/\r?\n\s*Deskflow update:/i, 1)[0]?.trim() || '';
  if (/^(?:RP|Value) pending\s*:/i.test(text)) return '';
  return text.length <= NOTE_PREVIEW_LIMIT ? text : text.slice(0, NOTE_PREVIEW_LIMIT - 1).trimEnd() + '…';
}

function RowCells({ row, onExpand, expanded }: { row: LotRow; onExpand: () => void; expanded: boolean }) {
  const saved = recorded(row.working?.value) ? row.working : row.saved;
  const proposed = row.proposed;
  const showSaved = recorded(saved?.value);
  const showProposed = recorded(proposed?.value) && (!showSaved || amount(saved!.value!) !== amount(proposed!.value!));
  const savedNote = shortNote(saved?.note);
  const proposedNote = shortNote(proposed?.note);
  const note = showSaved
    ? savedNote || (recorded(proposed?.value) && !showProposed ? proposedNote : '')
    : showProposed ? proposedNote : '';
  const pendingReason = row.upcoming && !showSaved && !showProposed
    ? (row.working?.note || row.saved?.note)?.match(/^(?:RP|Value) pending\s*:\s*([^\r\n]+)/i)?.[1] || row.schedule?.reasons?.[0]
    : undefined;

  return <>
    <td className={cell}>{row.category || '—'}</td>
    <td className={cell}>{lotType(row) || '—'}</td>
    <td className={cell}>{location(row) || '—'}</td>
    <th scope="row" className={`${cell} min-w-44 break-words text-left font-medium`}>
      <button type="button" aria-expanded={expanded} className={`${action} text-left`} onClick={onExpand}>{row.lot}</button>
      {row.catalogue && <small className="block font-normal text-slate-500">{row.catalogue}</small>}
      {row.description && <span className="mt-1 block whitespace-pre-line text-xs font-normal text-slate-600">{row.description}</span>}
    </th>
    <td className={`${cell} min-w-28`}>
      <span className="whitespace-nowrap">{displayDate(row.date)}</span>
      {row.time && <small className="block">{labelTime(row.time)} IST</small>}
      {row.status && <small className="mt-1 block text-slate-600">{row.status}</small>}
      {pendingReason && <small className="mt-1 block text-amber-900">{pendingReason}</small>}
    </td>
    <td className={`${cell} min-w-24`}>{showSaved || showProposed ? <details>
      <summary className={action}>Show RP</summary>
      {showSaved && <p className="mt-2"><small className="block">Workbook</small>{amount(saved!.value!)} <small>{saved?.unit}</small></p>}
      {showProposed && <p className="mt-2"><small className="block">Proposed</small>{amount(proposed!.value!)} <small>{proposed?.unit}</small></p>}
    </details> : row.upcoming ? 'Pending evidence' : '—'}</td>
    <td className={`${cell} min-w-44 whitespace-pre-line break-words text-xs leading-5`}>
      {row.excelSource && <small className="block font-semibold text-emerald-800">{row.excelSource}</small>}
      {row.excelSource ? savedNote.replace(/^\[Excel verified\]\s*/i, '') || 'Justification missing in Excel' : note || '—'}
    </td>
  </>;
}

function TableHead({ labels = columns }: { labels?: string[] }) {
  return <thead className="bg-slate-100 text-xs font-semibold text-slate-700">
    <tr>{labels.map(column => <th key={column} scope="col" className="px-3 py-2.5 text-left">{column}</th>)}</tr>
  </thead>;
}

function RelatedHistory({ row, index }: { row: LotRow; index: Map<string, LotRow[]> }) {
  const [limit, setLimit] = useState(RELATED_PAGE_SIZE);
  const related = [...new Set(relatedKeys(row).flatMap(key => index.get(key) || []))]
    .filter(old => old.id !== row.id && (!row.date || !old.date || old.date < row.date))
    .flatMap(old => {
      const price = [old.working, old.saved, old.proposed].find(candidate => recorded(candidate?.value));
      return price && recorded(price.value) ? [{ old, price, value: price.value }] : [];
    })
    .sort((a, b) => (b.old.date || '').localeCompare(a.old.date || ''));

  return <div className="mb-3">
    <h3 className="mb-2 font-semibold">Similar old rows for {row.lot}</h3>
    {related.length ? <>
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-sm" aria-label={`Similar old rows for ${row.lot}`}>
          <TableHead labels={['Date', 'RP', 'Justification']} />
          <tbody>{related.slice(0, limit).map(({ old, price, value }) => <tr key={old.id}>
            <th scope="row" className={`${cell} w-28 whitespace-nowrap text-left font-medium`}>{displayDate(old.date)}</th>
            <td className={`${cell} w-32 min-w-24`}>
              <details>
                <summary className={action}>Show RP</summary>
                <p className="mt-1 tabular-nums">{amount(value)} {price.unit && <small className="block">{price.unit}</small>}</p>
              </details>
            </td>
            <td className={`${cell} min-w-44 whitespace-pre-line break-words text-xs leading-5`}>{shortNote(price.note) || '—'}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {limit < related.length && <button type="button" className={`${action} mt-2`} onClick={() => setLimit(current => current + RELATED_PAGE_SIZE)}>Show more history</button>}
    </> : <p className="text-slate-600">No earlier matching rows with a recorded RP.</p>}
  </div>;
}

export function LotCard({ title, rows, pending, error, empty, index, filter, renderEvidence }: {
  title: string;
  rows: LotRow[];
  pending?: boolean;
  error?: string;
  empty: string;
  index: Map<string, LotRow[]>;
  filter?: string;
  renderEvidence: (row: LotRow) => ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState('');
  const [evidence, setEvidence] = useState(false);
  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const words = deferredQuery.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return rows.filter(row => {
      if (filter && filter !== 'all' && row.current?.proposal?.status !== filter) return false;
      if (!words.length) return true;
      const search = [row.lot, row.catalogue, row.category, lotType(row), location(row), row.description,
        row.status, row.date, displayDate(row.date)].join(' ').toLowerCase();
      return words.every(word => search.includes(word));
    });
  }, [rows, deferredQuery, filter]);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1));
  const start = currentPage * PAGE_SIZE;
  const displayed = filtered.slice(start, start + PAGE_SIZE);

  return <section aria-label={title} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      <input type="search" aria-label={`Search ${title.toLowerCase()}`} value={query}
        placeholder="Lot, station, train or category"
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm sm:w-72"
        onChange={event => { setQuery(event.target.value); setPage(0); setExpanded(''); }} />
    </div>
    {error && <p role="status" className="mb-3 text-sm text-amber-900">{error}</p>}
    {displayed.length ? <>
      <div className="overflow-x-auto rounded-lg border border-slate-200" tabIndex={0} aria-label={`${title} table`} role="region">
        <table className="w-full text-sm" aria-label={title}>
          <TableHead />
          <tbody>{displayed.map(row => {
            const open = expanded === row.id;
            return <Fragment key={row.id}>
              <tr className={open ? 'bg-emerald-50' : undefined}>
                <RowCells row={row} expanded={open} onExpand={() => { setExpanded(open ? '' : row.id); setEvidence(false); }} />
              </tr>
              {open && <tr><td colSpan={columns.length} className="border-b border-slate-200 bg-slate-50 p-3">
                <RelatedHistory row={row} index={index} />
                <button type="button" aria-expanded={evidence} className={action} onClick={() => setEvidence(value => !value)}>
                  {evidence ? 'Hide evidence and review' : 'Open evidence and review'}
                </button>
                {evidence && <div className="mt-3">{renderEvidence(row)}</div>}
              </td></tr>}
            </Fragment>;
          })}</tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <p role="status" className="text-slate-600">{start + 1}–{start + displayed.length} of {filtered.length.toLocaleString('en-IN')}</p>
        {filtered.length > PAGE_SIZE && <div className="flex gap-3">
          <button type="button" className={`${action} disabled:opacity-40`} disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button>
          <button type="button" className={`${action} disabled:opacity-40`} disabled={start + PAGE_SIZE >= filtered.length} onClick={() => setPage(currentPage + 1)}>Next</button>
        </div>}
      </div>
    </> : <p role="status" className="text-sm text-slate-600">{pending ? 'Loading lots…' : deferredQuery || (filter && filter !== 'all') ? 'No lots match this search.' : empty}</p>}
  </section>;
}
