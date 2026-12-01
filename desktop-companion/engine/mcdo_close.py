"""Close the previous month after verified IREPS, Sheets and Oracle updates."""
from datetime import date, datetime, timedelta
from io import BytesIO
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from urllib.request import urlopen
from zipfile import ZipFile

from mcdo_assets import read_ireps_assets
from mcdo_gateway import GATEWAY

ALL_FILES = Path(r'D:\ANIL\Publicity files\MCDO\MCDO\All Files')


def month_end(today):
    return today.replace(day=1) - timedelta(days=1)


def update_draft(request, path, report, updates):
    configuration = {**report['configuration'], **updates}
    if configuration == report['configuration']:
        return report
    return request(path + '/draft', {'configuration': configuration, 'expected_revision': report['revision']})


def capture_monthly_assets(request, client, today):
    """Preserve the portal's first-day position before it rolls forward."""
    if today.day != 1:
        return False
    period = month_end(today).strftime('%Y-%m')
    path = '/monthly/' + period
    report = request(path)
    if report['configuration']['assets_verified']:
        return False

    def fetch(url, form):
        response = client.post(url, form=form, timeout=20000) if form else client.get(url, timeout=20000)
        try:
            if not response.ok:
                raise RuntimeError(f'IREPS asset report HTTP {response.status}.')
            return response.text()
        finally:
            response.dispose()

    assets = read_ireps_assets(fetch, period, today)
    update_draft(request, path, report, assets)
    return True


def save_workbook(period, version, folder=ALL_FILES):
    if not folder.is_dir():
        return False
    name, version_id = version['filename'], version['id']
    if not re.fullmatch(r'SBC_MCDO_' + period.replace('-', '_') + r'_[A-Za-z]+_v\d+\.xlsx', name):
        raise ValueError('Unexpected MCDO workbook filename.')
    if not re.fullmatch(r'[0-9a-f-]{36}', version_id):
        raise ValueError('Unexpected MCDO workbook version.')
    with urlopen(f'{GATEWAY}/monthly/{period}/download/{version_id}', timeout=45) as response:
        content = response.read()
    with ZipFile(BytesIO(content)) as workbook:
        if 'xl/workbook.xml' not in workbook.namelist() or workbook.testzip():
            raise ValueError('The downloaded MCDO workbook could not be verified.')
    target = folder / name
    # Windows rename is atomic and declines to replace an existing file.
    with NamedTemporaryFile(dir=folder, suffix='.tmp', delete=False) as stream:
        stream.write(content)
        staged = Path(stream.name)
    try:
        try:
            staged.rename(target)
        except FileExistsError:
            if target.read_bytes() != content:
                raise ValueError(f'{name} already exists with different contents.')
    finally:
        staged.unlink(missing_ok=True)
    return True


def advance_coverage(previous_through, start, end):
    if previous_through and start <= previous_through + timedelta(days=1):
        return max(previous_through, end)
    return previous_through


def finish_month(request, run, coverage, save_coverage, settings, today):
    result = run.get('result') or {}
    if not (result.get('earnings_verified') and result.get('master_verified') and result.get('database')):
        return None
    start, end = [datetime.strptime(settings[key], '%d/%m/%Y').date() for key in ('start', 'end')]
    close = month_end(today)
    period = close.strftime('%Y-%m')
    path = '/monthly/' + period
    report = request(path)
    config = report['configuration']
    earlier = None

    def earlier_configuration():
        nonlocal earlier
        if earlier is None:
            previous = (close.replace(day=1) - timedelta(days=1)).strftime('%Y-%m')
            old = request('/monthly/' + previous)
            earlier = old['configuration'] if old['status'] == 'Ready to Download' else {}
        return earlier

    verified = [date.fromisoformat(value) for value in
                (coverage.get('verified_through'), config['earnings_checked_through']
                 if config['earnings_complete'] and not report['issues'] else None)
                if value]
    through = max(verified, default=None)
    if through is None or start > through + timedelta(days=1):
        prior = earlier_configuration()
        if prior.get('earnings_complete') and prior.get('earnings_checked_through'):
            through = max(date.fromisoformat(prior['earnings_checked_through']), through or date.min)
    through = advance_coverage(through, start, end)
    if through:
        coverage['verified_through'] = through.isoformat()
        save_coverage(coverage)

    if report['status'] != 'Ready to Download':
        updates = {}
        if not config['annual_target_crore'] and close.month != 4:
            prior = earlier_configuration()
            if prior.get('annual_target_crore') and prior.get('target_source'):
                updates.update(annual_target_crore=prior['annual_target_crore'], target_source=prior['target_source'])
        if through and through >= close and not report['issues'] and not config['earnings_complete']:
            updates.update(earnings_complete=True, earnings_checked_through=through.isoformat(),
                           earnings_note=f'Continuous verified IREPS coverage, Sheets readback and Oracle import. '
                                         f'Latest run {run["run_id"]}.')
        report = update_draft(request, path, report, updates)
        if report['pending'] or report['issues']:
            return {'ready': False, 'period': period}
        version = request(path + '/complete', {'fingerprint': report['fingerprint']})
    else:
        version = report['versions'][0]

    if coverage.get('saved_version') != version['id'] and save_workbook(period, version):
        coverage['saved_version'] = version['id']
        save_coverage(coverage)
    return {'ready': True, 'period': period, 'saved_locally': coverage.get('saved_version') == version['id']}
