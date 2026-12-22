export type EqData = {
  applicationDate: string; diaryNo: string; train: string; journeyDate: string; pnr: string;
  from: string; to: string; travelClass: string; berths: string; passengers: string[];
  mobile: string; requesterName: string; designation: string; address: string;
  reason: string; applicantSignature: string; officer: string; officerMobile: string;
};
export const blankEq = (): EqData => ({
  applicationDate: new Date().toLocaleDateString('en-GB'), diaryNo: '', train: '', journeyDate: '', pnr: '',
  from: '', to: '', travelClass: '', berths: '', passengers: ['', '', ''], mobile: '',
  requesterName: '', designation: '', address: '', reason: '', applicantSignature: '', officer: '', officerMobile: '',
});
const pick = (text: string, patterns: RegExp[]) => {
  for (const pattern of patterns) { const match = text.match(pattern); if (match?.[1]?.trim()) return match[1].trim().replace(/[.,;]+$/, ''); }
  return '';
};
export function parseEqMessage(message: string): Partial<EqData> {
  const text = message.replace(/\r\n?/g, '\n').trim()
    .replace(/^[ \t]*[-•][ \t]+/gm, '')
    .replace(/(^|[ \t\n])\*([^*\n]+)\*(?=[ \t:\n]|$)/g, '$1$2')
    .replace(
      /[.,;][ \t]+(?=(?:(?:passenger|pax)[ \t]*\d+[ \t]*[:.)-]|(?:name|passenger names?|mobile|mob\.?|phone|designation|reason|purpose|applicant|recommending officer)[ \t]*[:#-]|(?:mobile|mob\.?|phone)[ \t]+(?:\+91[- \t]?)?[6-9]\d|(?:request(?:ed)?|req\.?)\s+by\b))/gi,
      '\n',
    );
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
  const result: Partial<EqData> = {};
  const tenDigitNumbers = [...text.matchAll(/\b\d{10}\b/g)].map(match => match[0]);
  const labelledPnr = pick(text, [/\bPNR\s*(?:no\.?|number)?\s*[:#-]?\s*(\d{10})\b/i]);
  const labelledMobile = pick(text, [/\b(?:mobile|phone|contact|mob)\.?[ \t]*(?:no\.?|number)?[ \t]*[:#-]?[ \t]*(?:\+91[- \t]?)?([6-9]\d{9})\b/i]);
  result.pnr = labelledPnr || tenDigitNumbers.find(number => number !== labelledMobile && !/^[6-9]/.test(number)) || tenDigitNumbers.find(number => number !== labelledMobile) || '';
  result.train = pick(text, [
    /\b(?:train(?:[ \t]+(?:no\.?|number))?|tr\.?[ \t]*no\.?)[ \t]*[:#-]?[ \t]*(\d{5}\b(?:[ \t]+[\p{L}][^\n,;]*?)?)(?=[ \t]+(?:PNR|DOJ|journey date|date of journey|from|class)\b|[\n,;]|$)/iu,
    /\b(\d{5})\b/,
  ]);
  result.journeyDate = pick(text, [/(?:date of journey|journey date|doj|travel date|journey on|travelling on)\s*[:#-]?\s*(\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4})/i, /\b(\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4})\b/]);
  const routeLine = text.match(/(?:^|\n)[ \t]*([A-Z]{2,5})[ \t]+[Tt][Oo][ \t]+([A-Z]{2,5})[ \t]*(?=[\n.,;]|$)/);
  const hyphenatedRoute = text.match(/\b([A-Z]{2,5})\s*[-–]\s*([A-Z]{2,5})\b/);
  result.from = pick(text, [/\bfrom[ \t]*[:#-][ \t]*([^\n,;]+?)(?=[ \t]+to\b|[\n,;]|$)/i])
    || routeLine?.[1] || pick(text, [/\bfrom\s+([A-Z][A-Z ]{1,25}?)(?=\s+to\b|[,.;\n]|$)/i])
    || hyphenatedRoute?.[1] || '';
  result.to = pick(text, [/\bto[ \t]*[:#-][ \t]*([^\n,;]+)/i])
    || routeLine?.[2] || pick(text, [/\bto\s+([A-Z][A-Z ]{1,25}?)(?=\s+(?:on|by|in|for|class|pnr)\b|[,.;\n]|$)/i])
    || hyphenatedRoute?.[2] || '';
  result.travelClass = pick(text, [/(?:class|travel class)\s*[:#-]?\s*(1A|2A|3A|3E|SL|CC|EC|2S|FC|AC first|sleeper)\b/i, /\b(1A|2A|3A|3E|SL|CC|EC|2S|FC)\b/i]);
  result.berths = pick(text, [
    /\b(\d{1,2})[ \t]+(?:berths?|seats?)\b/i,
    /\b(?:berths?|seats?|pax|passengers?)\s*(?:required|requested)?[ \t]*[:#-]?[ \t]*(\d{1,2})(?=[ \t]*(?:[.,;\n]|$))/i,
  ]);
  result.mobile = labelledMobile || [...tenDigitNumbers].reverse().find(number => number !== result.pnr && /^[6-9]/.test(number)) || '';
  result.diaryNo = pick(text, [/(?:diary|reference)\s*(?:no\.?|number)?\s*[:#-]\s*([^\n,;]+)/i]);
  const requester = pick(text, [
    /\b(?:request(?:ed)?|req\.?)\s+by\b[ \t]*[:#-]?[ \t]*\n[ \t]*name[ \t]*[:#-][ \t]*([^\n,;]+)/i,
    /\b(?:request(?:ed)?|req\.?)\s+by\b[ \t]*[:#-]?[ \t]*([^\s:#,;-][^\n,;]*)/i,
    /\b(?:applicant|recommending person)\s*[:#-]\s*([^\n,;]+)/i,
  ]);
  const [requesterName, requesterDesignation] = requester.split(/[ \t]+[-–][ \t]+/, 2);
  result.requesterName = requesterName;
  result.designation = pick(text, [/(?:designation|design\.?|desig\.?|post)\s*[:#-]\s*([^\n,;]+)/i]);
  if (!result.designation && requesterDesignation) result.designation = requesterDesignation;
  result.address = pick(text, [/(?:address|office)\s*[:#-]\s*([^\n]+)/i]);
  result.reason = pick(text, [/(?:special reason|reason(?: for journey)?|purpose)\s*[:#-]\s*([^\n]+)/i]);
  result.officer = pick(text, [/(?:recommending officer)\s*[:#-]\s*([^\n,;]+)/i]);
  const passengerEntries = lines.map(line => pick(line, [
    /^(?:passenger|pax)[ \t]*\d+[ \t]*[:.)-]?[ \t]*(\p{L}[^\n]*)/iu,
    /^(?:passenger|pax)\b(?![ \t]+(?:names?|mobile|phone|count|details)\b)[ \t]*[:.)-]?[ \t]*(\p{L}[^\n]*)/iu,
    /^\d+[.)][ \t]*(\p{L}[^\n]*)/u,
  ])).filter(Boolean);
  const namedPassengers = pick(text, [/(?:^|[\n,;])\s*(?:passenger names?|names? of passengers)\s*[:#-]\s*([^\n]+)/i]);
  const beforeRequester = text.split(/(?:^|\n)[ \t]*(?:(?:request(?:ed)?|req\.?)\s+by|applicant|recommending person)\b/i, 1)[0];
  const unqualifiedName = pick(beforeRequester, [/(?:^|\n)[ \t]*name[ \t]*[:#-][ \t]*([^\n]+)/i]);
  const passengers = passengerEntries.length ? passengerEntries : (namedPassengers || unqualifiedName).split(/\s*[,;]\s*/).filter(Boolean);
  const shorthandPassenger = lines.find(line => /^[A-Za-z][A-Za-z .'-]{1,50}\s*\+\s*\d{1,2}$/.test(line));
  if (shorthandPassenger) { result.passengers = [shorthandPassenger, '', '']; result.berths = String(Number(shorthandPassenger.match(/\+\s*(\d{1,2})$/)?.[1] || 0) + 1); }
  else if (passengers.length) result.passengers = [...passengers, '', '', ''].slice(0, 3);
  if (!result.berths && result.passengers?.filter(Boolean).length) result.berths = String(result.passengers.filter(Boolean).length);
  return Object.fromEntries(Object.entries(result).filter(([, value]) => value !== '' && value !== undefined));
}
