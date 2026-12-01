"""Read the SBC asset position and monthly creations from authenticated IREPS reports."""
import hashlib
import re
from calendar import monthrange
from datetime import date, datetime, timedelta
from urllib.parse import urlencode

from lxml import html

BASE = 'https://www.ireps.gov.in/epsn/commAuction/'
UNIT = 'BANGALORE DIVISION-COMMERCIAL'
SCOPE = {'orgZone': '15', 'orgSubUnitDept': '03', 'unit': '752954'}
DIRECT = {'ATM': ('ATMs', 'ATM'), 'Misc Static Services': ('Misc Static Services',) * 2,
          'PMBJK': ('PMBJKs', 'PMBJK'), 'Misc Mobile Services': ('Misc Mobile Services',) * 2,
          'Hybrid NFR': ('Hybrid NFR',) * 2}
ADVERTISING = {'Advertising - On Station Premise (Digital)': 'RDN', 'Advertising - Out of Home': 'OOH',
               'Advertising - Train Interior': 'Mobile Assets', 'Advertising - Train Exterior (Full Face)': 'Mobile Assets'}
CABS = {'Parking - Radio Taxi', 'Parking - App Based Cab'}


def text(node):
    return ' '.join(node.text_content().split())


def table_rows(table):
    return [[text(cell) for cell in row.xpath('./th|./td')]
            for row in table.xpath('./tr|./thead/tr|./tbody/tr')]


def only(values, description):
    if len(values) != 1:
        raise ValueError('IREPS did not return one ' + description + '.')
    return values[0]


def count(value):
    if not re.fullmatch(r'\d{1,7}', value.replace(',', '')):
        raise ValueError('IREPS asset count is missing or invalid.')
    return int(value.replace(',', ''))


def read_ireps_assets(fetch, period, today):
    """The first-day position is eligible and keeps its actual IREPS timestamp."""
    year, month = map(int, period.split('-'))
    start = date(year, month, 1)
    end = start.replace(day=monthrange(year, month)[1])
    documents = []

    def read(path, form=None):
        response = fetch(BASE + path, form)
        doc = html.fromstring(response)
        if doc.xpath('//input[@type="password"]') or 'Your session has expired' in text(doc):
            raise ValueError('Sign in to IREPS in the SBC NAV Updater to retrieve asset reports.')
        documents.append(hashlib.sha256(response.encode()).hexdigest())
        return doc

    utilization = read('assetUtilizationReport.do')
    stamp = only([text(node) for node in utilization.xpath('//span[contains(., "Position as on")]')],
                 'dated asset utilization position')
    position = datetime.strptime(stamp, 'Position as on %d/%m/%Y %H:%M')
    if position.date() not in (end, end + timedelta(days=1)) or position.date() > today:
        raise ValueError(f'IREPS offers the current asset position ({position:%d/%m/%Y %H:%M} IST). '
                         f'The required reporting dates for {period} are {end:%d/%m/%Y} or the following day.')
    headings, *rows = table_rows(only(utilization.xpath('//table[@id="reportTable"]'), 'utilization table'))
    i = only([i for i, row in enumerate(rows) if row[:3] == ['SWR', UNIT, 'Total Registered']],
             'SWR Bangalore Division asset position')
    if [row[0] for row in rows[i + 1:i + 3]] != ['Leased', 'Idle']:
        raise ValueError('IREPS did not return both the leased and idle counts.')
    registered = dict(zip(headings[3:], map(count, rows[i][3:]), strict=True))
    leased, idle = [dict(zip(headings[3:], map(count, row[1:]), strict=True)) for row in rows[i + 1:i + 3]]
    if any(registered[column] != leased[column] + idle[column] for column in registered):
        raise ValueError('The utilization totals for registered, leased and idle assets do not reconcile.')
    if any(report['Total'] != sum(n for label, n in report.items() if label != 'Total')
           for report in (registered, leased, idle)):
        raise ValueError('IREPS utilization category counts do not add up to the total.')

    def detail(path, params, expected, creation=False):
        doc = read(path, params) if creation else read(path + '?' + urlencode(params))
        category_label = 'Asset Category/Sub Category' if creation else 'Asset Category'
        unit_label = 'Reg. Unit' if creation else 'Unit'
        unit_value = UNIT + '/SOUTH WESTERN RLY' if creation else UNIT
        tables = [rows for table in doc.xpath('//table') if (rows := table_rows(table))
                  and {'Asset Code', category_label, unit_label}.issubset(rows[0])]
        header, *items = only(tables, 'asset detail table')
        code, category, unit = (header.index(label) for label in ('Asset Code', category_label, unit_label))
        if len(items) != expected or len({row[code] for row in items}) != expected:
            raise ValueError('IREPS asset detail count does not match its report total.')
        if any(row[unit] != unit_value for row in items):
            raise ValueError('IREPS asset details include a different division.')
        return [row[category] for row in items]

    dates = {'startDate': start.strftime('%d/%m/%Y'), 'endDate': end.strftime('%d/%m/%Y')}
    summary_path = 'viewAssetSummaryReport.do'
    form_doc = read(summary_path)
    form = {node.get('name'): node.get('value', '') for node in
            form_doc.xpath('//form[@name="newAssetForm"]//input[@type="hidden" and @name]')}
    if not form:
        raise ValueError('IREPS did not return the asset creation report form.')
    created_doc = read(summary_path, {**form, **SCOPE, **dates, 'activity': 'submit', 'orgCode': '01',
                                      'assetStatus': 'A', 'showUnitWiseFlag': 'Y', 'submit': 'Submit'})
    for field, value in dates.items():
        if created_doc.xpath(f'//input[@name="{field}"]/@value') != [value]:
            raise ValueError('IREPS did not confirm the requested asset creation dates.')
    columns, *creation_rows = only([rows for table in created_doc.xpath('//table')
                                    if (rows := table_rows(table)) and rows[0][:3] == ['Zone', 'Unit', 'Parcel']],
                                   'asset creation results table')
    if creation_rows:
        creation_row = only([row for row in creation_rows if row[:2] == ['South Western Railway', UNIT]],
                            'SWR Bangalore Division asset creation row')
        created = dict(zip(columns[2:], map(count, creation_row[2:]), strict=True))
    else:
        # For the submitted, scoped creation report, IREPS returns the column
        # headers without data rows when there are no approved creations.
        created = dict.fromkeys(columns[2:], 0)

    fields = ('registered', 'leased', 'newly_created')
    assets = {category: dict(zip(fields, (registered[util], leased[util], created[summary]), strict=True))
              for category, (util, summary) in DIRECT.items()}
    for category in (*dict.fromkeys(ADVERTISING.values()), 'App Based Cab'):
        assets[category] = dict.fromkeys(fields, 0)
    for column, code in (('Advertising', '101104'), ('Parking', '101103')):
        for field, status, totals in zip(fields, ('REG', 'LEA', 'A'), (registered, leased, created), strict=True):
            expected = totals[column]
            if not expected:
                continue
            if status == 'A':
                labels = detail('viewAssetDetail.do', {**SCOPE, **dates, 'pp': 'ON', 'activity': 'submit',
                                'regCat': code, 'regSubCat': '-1', 'sectionId': '-2', 'orgCode': '01',
                                'assetStatus': 'A'}, expected, creation=True)
            else:
                labels = detail('viewAssetUtilReport.do', {**SCOPE, 'activity': 'display', 'category': code,
                                'organization': '01', 'unitDrp': SCOPE['unit'], 'assetCnt': status}, expected)
            for label in labels:
                if column == 'Advertising':
                    if label not in ADVERTISING:
                        raise ValueError(f'Unmapped IREPS advertising category: {label}.')
                    assets[ADVERTISING[label]][field] += 1
                elif label in CABS:
                    assets['App Based Cab'][field] += 1
                elif label not in {'Parking - Mixed', 'Parking - Two Wheeler', 'Parking - Access Controlled'}:
                    raise ValueError(f'Unmapped IREPS parking category: {label}.')
    for values in assets.values():
        if max(values['leased'], values['newly_created']) > values['registered']:
            raise ValueError('An MCDO asset category does not reconcile with its registered count.')
    fingerprint = hashlib.sha256(''.join(documents).encode()).hexdigest()
    return {'asset_position_date': position.date().isoformat(), 'assets_verified': True, 'assets': assets,
            'asset_source': f'IREPS Asset Utilization Report and detail records, SWR Bangalore Division, '
                            f'position {position:%d/%m/%Y %H:%M} IST. Asset Summary Report, approved creations '
                            f'from {dates["startDate"]} through {dates["endDate"]}. Source SHA256 {fingerprint}.'}
