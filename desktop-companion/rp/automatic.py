"""Source-backed drafts from exact IREPS history and the selected workbooks."""
import re
from datetime import date, timedelta
from decimal import Decimal
from urllib.parse import urlsplit

from .history_library import code, day
from .rules import UNITS, canonical_unit, money, number

RETEST_POLICY = 'RP fixation.xlsx Sheet1 D30'
RETRY = {'Rejected', 'No Bids', 'Withdrawn'}
SCOPE_FIELDS = ('asset', 'category', 'description', 'location', 'duration', 'escalation',
                'priority', 'instructions', 'documents')


def family_for(lot):
    category = code(lot.get('category'))
    if category.startswith('parcel'):
        return 'Parcel'
    if category.startswith(('catering', 'multipurpose')):
        return 'Catering / MPS'
    if 'food truck' in code(lot.get('description')):
        return 'Food truck'
    if category.startswith(('parking', 'pay & use', 'pay and use')):
        return 'Parking / Pay & Use'
    if category.startswith(('publicity', 'advertisement', 'advertising')):
        return 'Publicity'
    return 'Shop (case by case)'


def official(url):
    parts = urlsplit(str(url or ''))
    return parts.scheme == 'https' and parts.netloc in ('www.ireps.gov.in', 'ireps.gov.in')


def identity(row):
    return code(row.get('catalogue')), code(row.get('previous_lot') or row.get('lot'))


def scope(row):
    details = row.get('lot_details') or {}
    if not official(details.get('source')) or code(details.get('lot')) != code(row.get('lot')):
        return {}
    required = ('asset', 'category', 'description', 'duration', 'escalation', 'priority')
    # Train parcels identify their route/compartment through the published asset
    # and description. Their lot pages do not have a station-style location.
    if family_for(row) != 'Parcel':
        required += ('location',)
    elif not positive(details.get('trips')):
        return {}
    if not all(details.get(k) for k in required):
        return {}
    if not all(k in details for k in SCOPE_FIELDS) or details.get('documents_unreadable'):
        return {}
    if canonical_unit(details.get('unit')) != canonical_unit(row.get('rate_unit')):
        return {}
    return details


def same_scope(current, previous, lot, event, family):
    if not previous or any(current[k] != previous[k] for k in SCOPE_FIELDS):
        return False
    if canonical_unit(lot.get('rate_unit')) != canonical_unit(event.get('rate_unit')):
        return False
    if family == 'Parcel' or canonical_unit(lot.get('rate_unit')).startswith('Per '):
        return bool(current.get('trips') and current['trips'] == previous.get('trips'))
    return True


def positive(value):
    try:
        return number(value) > 0
    except ValueError:
        return False


def workbook_basis(rows, lot, event, family):
    group = 'parcel' if family == 'Parcel' else 'commercial'
    columns = ('Q', 'R', 'M', 'P', 'S') if group == 'parcel' else ('L', 'N', 'E', 'F', 'G')
    matches = {}
    for row in rows:
        expected_sheet = 'Sheet1 (2)' if group == 'parcel' else 'Table1'
        if row.get('book') != group or row.get('sheet') != expected_sheet:
            continue
        cells = row['cells']
        source_day = cells.get('A', {}).get('date') or day(cells.get('A', {}).get('value'))
        name, catalogue, rate, note, unit = (cells.get(key, {}).get('value') for key in columns)
        if (code(catalogue), code(name)) == identity(event) and source_day == event['date']:
            matches[(row['book'], row['sheet'], row['row'])] = (row, rate, note, unit)
    if len(matches) != 1:
        return None
    row, rate, note, unit = next(iter(matches.values()))
    note = str(note or '').split('\nDeskflow update:', 1)[0].strip()
    if (not positive(rate) or not note or re.match(r'^(?:RP|Value) pending\s*:', note, re.I)
            or canonical_unit(unit) != canonical_unit(lot.get('rate_unit'))):
        return None
    return {'rate': str(money(rate)), 'sheet': row['sheet'], 'row': row['row'],
            'file': row['file'], 'catalogue': event['catalogue'], 'lot': event['lot'], 'date': event['date']}


def signed_basis(current, lot, event, agreements, today):
    for agreement in agreements:
        f, listing = agreement.get('fields', {}), agreement.get('listing', {})
        if (not official(agreement.get('source')) or agreement.get('unavailable')
                or (code(f.get('catalogue')), code(f.get('lot'))) != identity(event)
                or code(f.get('asset_code')) != code(current['asset'])
                or canonical_unit(f.get('rate_unit')) != canonical_unit(lot['rate_unit'])):
            continue
        lar = f.get('explicit_lar') or f.get('agreement_rate')
        if not positive(lar) or (event.get('bid_rate') not in (None, '') and
                                 (not positive(event['bid_rate']) or money(lar) != money(event['bid_rate']))):
            continue
        awardee = listing.get('Contractor', '').strip()
        if not awardee or (event.get('awardee') and code(event['awardee']) != code(awardee)):
            continue
        start, end, commencement = (day(v) for v in (f.get('contract_start_iso'), f.get('planned_contract_end_iso'), current.get('start')))
        if not start or not end or not commencement or not start <= today <= end < commencement:
            continue
        if code(listing.get('Status')) not in ('live', 'running', 'active'):
            continue
        yield agreement['contract'], str(money(lar)), end


def draft_inputs(lot, events, rows, agreements, history, today):
    """Return proposed inputs, matched events and a specific blocker when needed."""
    family = family_for(lot)
    current = scope(lot)
    if family not in ('Parking / Pay & Use', 'Publicity', 'Parcel'):
        return {}, [], 'A Finance-vetted fee or applicable case-specific pricing approval is needed for this asset.'
    if not current or canonical_unit(lot.get('rate_unit')) not in UNITS:
        issue = (lot.get('lot_details') or {}).get('issue')
        return {}, [], (issue + '. Read the current IREPS lot details to verify scope and terms.' if issue else
                        'Current IREPS lot details are missing the asset, rate unit, term or verifiable catalogue conditions.')
    if not history.get('complete') or history.get('to_date') != today:
        return {}, [], f'Closed IREPS auction history has not been checked through {today}.'
    if current['escalation'][0] != 'no' or current['priority'] != 'no':
        return {}, [], 'Review the catalogue escalation or right-of-first-refusal terms before using a historical RP.'

    matched = []
    for event in events:
        if event.get('date', '') > today or event.get('date', '') >= lot['start']:
            continue
        prior = scope(event)
        if prior and prior['asset'] != current['asset']:
            continue
        if not prior:
            return {}, [], f"Verify the asset scope and conditions for {event['catalogue']} ({event['date']})."
        if not same_scope(current, prior, lot, event, family):
            if not matched:
                return {}, [], f"Check the scope, term, rate unit or changed conditions in {event['catalogue']} ({event['date']})."
            break
        if not official(event.get('source')) or event.get('outcome') not in RETRY | {'Sold'}:
            return {}, [], f"Confirm the closed result for {event['catalogue']} ({event['date']})."
        matched.append(event)
        if (event['outcome'] == 'Sold' or matched[0]['outcome'] == 'Withdrawn'
                or family == 'Publicity'
                or family == 'Parking / Pay & Use' and
                sum(row['outcome'] in ('Rejected', 'No Bids') for row in matched) >= 2):
            break
    if not matched:
        return {}, [], 'No earlier closed IREPS result matches this asset and scope. A sourced starting RP is needed.'
    latest = matched[0]
    if history.get('from_date', '9999') > matched[-1]['date']:
        return {}, [], f"Complete closed-auction history back to {matched[-1]['date']} to verify this pricing chain."
    if len({(event['date'], *identity(event)) for event in matched}) != len(matched):
        return {}, [], 'Resolve duplicate closed auction identities before counting retests.'

    if latest['outcome'] == 'Sold':
        signed = list(signed_basis(current, lot, latest, agreements, today))
        if len(signed) != 1:
            return {}, [], f"Verify the signed agreement, comparable LAR and contract dates for {latest['catalogue']} ({latest['date']})."
        contract, rate, end = signed[0]
        basis = {'mode': 'running', 'base': rate, 'factor': '1', 'contract': contract, 'end': end}
        source = f'IREPS signed agreement {contract}'
    else:
        if any(event['outcome'] == 'Sold' for event in matched):
            return {}, [], 'A same-scope award precedes the retests. Verify its agreement and closure before continuing the prior RP.'
        prior = workbook_basis(rows, lot, latest, family)
        if not prior:
            return {}, [], f"Find the exact dated workbook RP, unit and working for {latest['catalogue']} ({latest['date']})."
        failures = [event for event in matched if event['outcome'] in ('No Bids', 'Rejected')]
        mode = 'withdrawn' if latest['outcome'] == 'Withdrawn' else 'retain'
        factor, base = Decimal(1), prior['rate']
        if mode != 'withdrawn' and family == 'Publicity':
            mode, factor = 'publicity', Decimal('.9')
        elif mode != 'withdrawn' and len(failures) >= 2:
            if family == 'Parcel':
                initial = workbook_basis(rows, lot, matched[-1], family)
                if not initial or latest['outcome'] == 'Rejected':
                    return {}, [], 'Verify the original parcel benchmark and any comparable rejected bid before applying the parcel-specific reduction.'
                base = initial['rate']
                previous_factor = Decimal(1) - Decimal('.1') * min(7, len(failures) - 2)
                if money(number(base) * previous_factor) != money(prior['rate']):
                    return {}, [], 'The previous parcel RP does not follow the original benchmark and verified failed-attempt count.'
                mode, factor = 'parcel', Decimal(1) - Decimal('.1') * min(7, len(failures) - 1)
            elif (latest['outcome'] == 'Rejected' and positive(latest.get('bid_rate')) and
                  number(latest['bid_rate']) > number(base) * Decimal('.6')):
                return {}, [], f"Check whether the important-station market-bid exception applies to {latest['catalogue']}."
            else:
                mode, factor = 'retest', Decimal('.9')
        if mode == 'parcel':
            prior = initial
        basis = {'mode': mode, 'base': base, 'factor': str(factor), 'workbook': prior,
                 'failed': sorted(event['date'] for event in failures)}
        policy = RETEST_POLICY if family == 'Parking / Pay & Use' else f'{family} RP rules'
        source = f"{prior['sheet']} row {prior['row']}; {policy}"
    return {'family': family, 'identity_verified': True, 'conditions_reviewed': True,
            'benchmark_source': source, 'automatic': basis}, list(reversed(matched)), ''


def calculate_draft(lot, events, inputs):
    from .rules import Result
    basis = inputs['automatic']
    base, factor = number(basis['base']), number(basis['factor'])
    value = money(base * factor)
    unit = {'Annual Licensing Fee': 'per year', 'Full Contract value': 'full contract',
            'Per Trip Licensing Fee': 'per trip', 'Per Round Trip Licensing Fee': 'per round trip'}[canonical_unit(lot['rate_unit'])]
    latest = events[-1]
    mode = basis['mode']
    if mode == 'running':
        reason = f"Running contract {basis['contract']} ends {basis['end']}. Retain its signed LAR."
    elif mode == 'withdrawn':
        reason = f"{latest['date']} withdrawn. Retain previous RP Rs {base}."
    elif mode == 'retain':
        reason = f"{latest['date']} {latest['outcome']}. Retain previous RP Rs {base} for the second test."
    elif mode == 'publicity':
        reason = f"{latest['date']} {latest['outcome']}. Reduce previous publicity RP Rs {base} by 10%."
    else:
        dates = ' and '.join(basis['failed'][:2]) if len(basis['failed']) == 2 else f"Latest {latest['date']}"
        reason = f"{len(basis['failed'])} failed auctions ({dates}). Apply factor {factor} to {'original parcel benchmark' if mode == 'parcel' else 'previous RP'} Rs {base}."
    note = f"{reason} {inputs['benchmark_source']}. Draft RP Rs {value} {unit}."
    if len(note) > 300:
        return Result(False, missing='Prepare a shorter source-backed justification within 300 characters.')
    return Result(True, str(value), '=ROUND(H{r}*I{r},2)', str(base), str(factor), note, rule='automatic_'+mode)
