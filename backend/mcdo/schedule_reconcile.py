"""Reconcile existing Auction Schedule rows with a complete IREPS snapshot."""
from collections import defaultdict
from datetime import date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import select

from database import SessionLocal
from mcdo.eauction import Sheets, _month, _request, _rows, _save_link, _sync_lock
from models import AuctionScheduleLink

IST = ZoneInfo('Asia/Kolkata')
ARCHIVE = 'IREPS Schedule Archive'
HEADERS = ['Date', 'Time', 'Category', 'EA Schedule ID', 'Catalogue ID', 'Status', 'Sync ID']


def reconciliation_plan(lots, rows, now):
    starts, matches = defaultdict(set), defaultdict(list)
    for lot in lots:
        catalogue = lot['catalogue'].strip().upper()
        start = datetime.fromisoformat(lot['start'])
        if catalogue.startswith(('SBC-', 'SBC_', 'SBC ')) and start.tzinfo:
            starts[catalogue].add(start.astimezone(IST))
    for row in rows:
        matches[row['catalogueId'].strip().upper()].append(row)
    plan, attention = [], []
    for catalogue, dates in starts.items():
        candidates = matches[catalogue]
        if not candidates:
            continue
        if len(dates) != 1:
            attention.append(catalogue)
            continue
        start = next(iter(dates))
        if start <= now:
            continue
        day, time = start.date().isoformat(), start.strftime('%H:%M')
        active = [row for row in candidates if row['status'] == 'scheduled']
        exact = [row for row in active if (row['date'], row['time']) == (day, time)]
        month = start.year * 12 + start.month
        linked = [row for row in active if row['syncId']]
        existing_exact = [row for row in candidates if (row['date'], row['time']) == (day, time)]
        if not active or len(linked) > 1 or (existing_exact and not exact) or (not exact and len(active) != 1):
            attention.append(catalogue)
            continue
        if linked and exact and linked[0] not in exact:
            attention.append(catalogue)
            continue
        keep = linked[0] if linked else max(exact or active, key=lambda r: (
            _month(r['sheetTab']) == month, _month(r['sheetTab']), r['sheetRow']))
        extras = [row for row in active if row != keep]
        if any(row['category'].strip().casefold() != keep['category'].strip().casefold() for row in extras):
            attention.append(catalogue)
            continue
        changed = (keep['date'], keep['time']) != (day, time)
        if changed or extras or _month(keep['sheetTab']) != month:
            plan.append((keep, extras, day, time, changed))
    return sorted(plan, key=lambda entry: (entry[2], entry[3])), sorted(attention)


def reconcile_schedule(snapshot, now):
    checked = datetime.fromisoformat(snapshot['checked_at'])
    if checked.astimezone(IST).date() != now.astimezone(IST).date():
        return {'updated': 0, 'attention': [], 'stale': True}
    with _sync_lock():
        sheets = Sheets()
        tabs, rows = _rows(sheets)
        plan, attention = reconciliation_plan(snapshot['lots'], rows, now)
        if plan:
            _apply(sheets, tabs, plan)
        _, live = _rows(sheets) if plan else (tabs, rows)
        remaining, unresolved = reconciliation_plan(snapshot['lots'], live, now)
        if remaining:
            raise RuntimeError('Updated schedule rows did not verify.')
        _verify_links(live, snapshot)
        return {'updated': len(plan), 'attention': sorted(set(attention + unresolved))}


def _verify_links(rows, snapshot):
    starts = defaultdict(set)
    for lot in snapshot['lots']:
        start = datetime.fromisoformat(lot['start']).astimezone(IST)
        starts[lot['catalogue'].strip().upper()].add((start.date().isoformat(), start.strftime('%H:%M')))
    active = defaultdict(list)
    for row in rows:
        key = row['catalogueId'].strip().upper()
        if starts[key] == {(row['date'], row['time'])} and row['syncId'] and row['status'] == 'scheduled':
            active[row['syncId']].append(row)
    with SessionLocal() as session:
        links = {link.sync_id: (link.auction_date.isoformat(), link.sheet_tab, link.sheet_row)
                 for link in session.scalars(select(AuctionScheduleLink).where(AuctionScheduleLink.sync_id.in_(list(active))))}
    for sync_id, entries in active.items():
        if len(entries) != 1 or sync_id not in links:
            continue
        row = entries[0]
        if links[sync_id] != (row['date'], row['sheetTab'], row['sheetRow']):
            _save_link(sync_id, None, row['category'], row['date'], row['scheduleId'], row['catalogueId'],
                       row['status'], row['sheetTab'], row['sheetRow'])


def _apply(sheets, tabs, plan):
    meta = _request(sheets, 'GET', '?fields=sheets.properties(sheetId,title,gridProperties)')
    properties = {sheet['properties']['sheetId']: sheet['properties'] for sheet in meta['sheets']}
    used = set(properties)
    requests, destinations = [], {}
    months = {_month(tab['title']): properties[tab['sheetId']] for tab in reversed(tabs)}
    archive = next((tab for tab in properties.values() if tab['title'] == ARCHIVE), None)

    def values(sheet_id, row, col, items):
        requests.append({'updateCells': {'start': {'sheetId': sheet_id, 'rowIndex': row, 'columnIndex': col},
                         'rows': [{'values': [{'userEnteredValue': {'stringValue': value}} for value in items]}],
                         'fields': 'userEnteredValue'}})

    def add_tab(title, hidden=False):
        sheet_id = max(used) + 1
        used.add(sheet_id)
        tab = {'sheetId': sheet_id, 'title': title, 'hidden': hidden,
               'gridProperties': {'rowCount': 1000, 'columnCount': 26, 'frozenRowCount': 1}}
        requests.append({'addSheet': {'properties': tab}})
        values(sheet_id, 0, 0, HEADERS)
        destinations[sheet_id] = 1
        return tab

    def next_row(tab, width):
        sheet_id = tab['sheetId']
        grid = tab['gridProperties']
        if sheet_id not in destinations:
            result = _request(sheets, 'GET', '/values:batchGet',
                              params={'ranges': "'"+tab['title'].replace("'", "''")+"'!1:"+str(grid['rowCount'])})
            destinations[sheet_id] = max(1, len(result['valueRanges'][0].get('values', [])))
        row = destinations[sheet_id]
        destinations[sheet_id] += 1
        for dimension, field, needed in [('ROWS', 'rowCount', row + 1), ('COLUMNS', 'columnCount', width)]:
            if needed > grid[field]:
                requests.append({'appendDimension': {'sheetId': sheet_id, 'dimension': dimension, 'length': needed-grid[field]}})
                grid[field] = needed
        return row

    def transfer(row, tab, move):
        sid = row['sheetId']
        width = properties[sid]['gridProperties']['columnCount']
        dest = next_row(tab, width)
        source = {'sheetId': sid, 'startRowIndex': row['sheetRow']-1, 'endRowIndex': row['sheetRow'],
                  'startColumnIndex': 0, 'endColumnIndex': width}
        destination = {'sheetId': tab['sheetId'], 'rowIndex': dest, 'columnIndex': 0}
        if not move:
            destination = {**source, 'sheetId': tab['sheetId'], 'startRowIndex': dest, 'endRowIndex': dest+1}
        requests.append({('cutPaste' if move else 'copyPaste'): {
            'source': source, 'destination': destination, 'pasteType': 'PASTE_NORMAL'}})
        return dest

    for keep, extras, day, time, changed in plan:
        if extras or changed:
            archive = archive or add_tab(ARCHIVE, hidden=True)
            for row in extras:
                transfer(row, archive, move=True)
            if changed:
                transfer(keep, archive, move=False)
        auction = date.fromisoformat(day)
        month = auction.year * 12 + auction.month
        tab = months.get(month)
        if tab is None:
            tab = months[month] = add_tab(auction.strftime('%B %y'))
        if _month(keep['sheetTab']) == month:
            tab = properties[keep['sheetId']]
            dest = keep['sheetRow']-1
        else:
            dest = transfer(keep, tab, move=True)
        if changed:
            values(tab['sheetId'], dest, 0, [auction.strftime('%d-%m-%Y'), time])
    _request(sheets, 'POST', ':batchUpdate', json={'requests': requests})
