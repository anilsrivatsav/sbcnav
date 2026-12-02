"""Record schedule and review changes from the authenticated Deskflow relay."""
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from itertools import islice
import re

from sqlalchemy import select, tuple_

from models import AuctionLotHistory

IST = timezone(timedelta(hours=5, minutes=30))
SCHEDULE_FIELDS = 'catalogue lot category start description time_known'


def _at(value):
    if not isinstance(value, str):
        return None
    try:
        stamp = datetime.fromisoformat(value)
    except ValueError:
        try:
            stamp = datetime.strptime(value, '%d-%m-%y %H:%M:%S')
        except ValueError:
            return None
    return stamp.replace(tzinfo=stamp.tzinfo or IST).astimezone(IST)


def _identity(entry):
    catalogue = str(entry.get('catalogue') or '').strip().upper()
    lot = str(entry.get('lot') or '').strip().upper()
    if catalogue.startswith(('SBC-', 'SBC_', 'SBC ')) and lot and len(catalogue) <= 160 and len(lot) <= 200:
        return catalogue, lot
    return None


def _unique(entries):
    rows, conflicts = {}, set()
    for entry in entries:
        if not isinstance(entry, dict) or not (key := _identity(entry)):
            continue
        if key in rows and rows[key] != entry:
            conflicts.add(key)
        rows[key] = entry
    return {key: entry for key, entry in rows.items() if key not in conflicts}


def _schedule(entry):
    raw_start = entry.get('start') or entry.get('date')
    start = _at(raw_start)
    if not start:
        return None
    result = {field: entry.get(field) or '' for field in ('catalogue', 'lot', 'category')}
    return {**result, 'start': start.isoformat(), 'time_known': len(raw_start.strip()) > 10,
            'description': entry.get('description') or entry.get('details') or ''}


def _fields(entry, names):
    return {key: entry[key] for key in names.split() if key in entry}


def _review(entry, collected_at):
    proposal = _fields(entry.get('proposal') or {}, 'revision status policy_version value formula base factor justification')
    verification = entry.get('verification') or {}
    sources = entry.get('review') or {}
    inputs = sources.get('inputs') or {}
    return {
        'collected_at': collected_at.isoformat(),
        'key': entry.get('key'),
        'rate_unit': entry.get('rate_unit') or '',
        'rule': entry.get('rule') or '',
        'proposal': proposal,
        'checks': verification.get('checks') or [],
        'basis': _fields(inputs, 'benchmark_source continuation'),
        'contract': _fields(sources.get('contract') or {}, 'id contract_id lar rate_unit status source award_date start end closed'),
        'precedents': entry.get('history') or [],
        'workbook': _fields(entry.get('workbook_source') or {}, 'file workbook path sheet row value notes'),
    }


def _matches_review(work, announced, collected, changed):
    if not work or work['start'][:10] != announced['start'][:10]:
        return False
    for field in ('category', 'description'):
        if ' '.join(work[field].split()).casefold() != ' '.join(announced[field].split()).casefold():
            return False
    if work['time_known'] and announced['time_known']:
        return work['start'] == announced['start']
    # Legacy Deskflow retains only the auction date. After an observed time change,
    # require a new collection before attaching any date-only evidence again.
    return changed is None or collected >= changed


def _rows(session, keys):
    # Keep the composite lookup comfortably below the bind limit on SQLite and PostgreSQL.
    remaining = iter(keys)
    while batch := list(islice(remaining, 250)):
        yield from session.scalars(select(AuctionLotHistory).where(
            tuple_(AuctionLotHistory.catalogue, AuctionLotHistory.lot).in_(batch)
        ))


def record_lots(session, published, overview, observed_at):
    """Called while the relay row is locked, in the same transaction as the sync."""
    published = published or {}
    published_at = _at(published.get('checked_at'))
    work = _unique(overview.get('lots') or [])
    collected_at = _at(overview.get('collected_at'))
    schedule = _unique(published.get('lots') or [])
    by_key = {(row.catalogue, row.lot): row for row in _rows(session, schedule.keys() | work.keys())}
    for key in schedule.keys() | work.keys():
        row = by_key.get(key)
        entry = work.get(key)
        announced = schedule.get(key)
        work_schedule = _schedule(entry) if entry and collected_at else None
        published_schedule = _schedule(announced) if announced and published_at else None
        # A newer complete schedule remains authoritative if an older collection is replayed.
        incoming = published_schedule or work_schedule
        if incoming is None:
            continue
        source_at = published_at if published_schedule else collected_at
        stored_at = _at(row.schedule.get('observed_at')) if row else None
        previous = row.schedule if row else {}
        if (not row and published_at and not published_schedule and collected_at <= published_at
                and _at(incoming['start']).date() >= published_at.date()):
            continue
        previous_core = _fields(previous, SCHEDULE_FIELDS)
        if previous_core:
            previous_core.setdefault('time_known', True)
        if stored_at is not None and (
            source_at < stored_at or previous_core['time_known'] and not incoming['time_known']
        ):
            incoming = previous_core
            source_at = stored_at
        changed_at = _at(previous.get('last_change_at'))
        events = list(row.events) if row else []
        review = row.review if row else {}
        if incoming != previous_core:
            events.append({'at': source_at.isoformat(), 'kind': 'schedule', 'data': incoming})
            if previous_core and previous_core['time_known']:
                changed_at = source_at
                review = {}
        next_schedule = {**incoming, 'observed_at': source_at.isoformat(),
                         'last_change_at': changed_at.isoformat() if changed_at else None}
        prior_collection = _at(review.get('collected_at'))
        if (_matches_review(work_schedule, incoming, collected_at, changed_at)
                and (prior_collection is None or collected_at >= prior_collection)):
            candidate = _review(entry, collected_at)
            if _review_content(candidate) != _review_content(review):
                events.append({'at': observed_at.isoformat(), 'kind': 'review', 'data': candidate})
            review = candidate
        if row is None:
            row = AuctionLotHistory(catalogue=key[0], lot=key[1])
            session.add(row)
        row.auction_at = _at(incoming['start'])
        row.schedule = next_schedule
        row.review = review
        row.events = events


def _review_content(review):
    return {key: value for key, value in review.items() if key != 'collected_at'}


def review_status(review, auction_at, as_of, archived=False):
    if not review:
        return 'pending', ['Deskflow has no saved review for this exact catalogue and lot at the current IREPS time. Refresh the lot to check saved history and workbook evidence.']
    checks = review.get('checks') or []
    relevant = [check for check in checks if check.get('code') != 'local_workbook']
    priority = ('identity', 'contract', 'bid', 'conditions', 'pricing_basis')
    open_checks = [check for check in relevant if check.get('state') != 'pass']
    open_checks.sort(key=lambda check: not any(part in check.get('code', '') for part in priority))
    reasons = [check.get('message') or 'A Deskflow evidence check needs review.' for check in open_checks]
    if not archived and _at(review['collected_at']).date() < min(as_of.date(), auction_at.date()):
        reasons.append('Refresh the scheduled lot and RP evidence in Deskflow for today.')
    required = {'scheduled_collection', 'history_coverage', 'calculation', 'pricing_basis', 'justification'}
    if required - {check.get('code') for check in relevant}:
        reasons.append('Run the Deskflow evidence and calculation checks.')
    proposal = review.get('proposal') or {}
    try:
        amount = Decimal(str(proposal.get('value')))
        valid_amount = amount.is_finite() and amount > 0
    except InvalidOperation:
        valid_amount = False
    remark = proposal.get('justification')
    if not review.get('rate_unit'):
        reasons.append('The IREPS rate unit is missing.')
    if not valid_amount and not any(check.get('code') == 'calculation' for check in open_checks):
        reasons.append('A verified positive RP calculation is missing.')
    if isinstance(remark, str) and len(remark) > 300:
        reasons.append('The IREPS justification exceeds 300 characters.')
    elif not (isinstance(remark, str) and remark.strip()) and not any(check.get('code') == 'justification' for check in open_checks):
        reasons.append('The IREPS justification is missing.')
    if reasons:
        return 'pending', list(dict.fromkeys(reasons))
    status = proposal.get('status')
    if status in ('ready_for_review', 'reviewed', 'saved'):
        if status == 'saved' and not any(c.get('code') == 'local_workbook' and c.get('state') == 'pass' for c in checks):
            return 'reviewed', ['Verify the workbook still matches the saved proposal.']
        return ('ready' if status == 'ready_for_review' else status), []
    return 'pending', ['Resolve outstanding evidence in Deskflow.']


def list_lots(session, published, month, now, rp_pending=False, history=False):
    published = published or {}
    now = now.astimezone(IST)
    current = _unique(published.get('lots') or [])
    if history:
        records = session.scalars(select(AuctionLotHistory).where(
            AuctionLotHistory.auction_at <= now
        )).all()
    elif month:
        start = date.fromisoformat(month + '-01')
        end = (start.replace(day=28) + timedelta(days=4)).replace(day=1)
        records = session.scalars(select(AuctionLotHistory).where(
            AuctionLotHistory.auction_at >= datetime.combine(start, datetime.min.time(), IST),
            AuctionLotHistory.auction_at < datetime.combine(end, datetime.min.time(), IST)
        )).all()
    else:
        records = list(_rows(session, current))
    lots = []
    unknown_status = 0
    for row in records:
        auction_at = _at(row.schedule['start'])
        published_lot = current.get((row.catalogue, row.lot))
        published_schedule = _schedule(published_lot) if published_lot else None
        is_current = bool(published_schedule and _at(published_schedule['start']) == auction_at and auction_at > now)
        if not (month or history) and not is_current:
            continue
        ireps_status = (published_lot or {}).get('ireps_status') or ''
        if rp_pending:
            if not ireps_status:
                unknown_status += 1
            if not re.fullmatch(r'RP\s*(?:pending|yet to be fixed)', ireps_status.strip(), re.I):
                continue
        status, reasons = review_status(row.review, auction_at, now, archived=auction_at <= now)
        if auction_at > now and not is_current:
            status = 'pending'
            reasons = ['This lot is absent from the latest published IREPS schedule.', *reasons]
        lots.append({
            **row.schedule, 'current': is_current, 'status': status, 'reasons': reasons,
            'review': row.review, 'events': row.events, 'ireps_status': ireps_status,
        })
    lots.sort(key=lambda item: (item['start'], item['catalogue'], item['lot']))
    return {'checked_at': published.get('checked_at'), 'lots': lots, 'unknown_status': unknown_status}
