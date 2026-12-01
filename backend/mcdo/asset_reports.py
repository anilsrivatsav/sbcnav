"""Validate a dated SBC asset count CSV against the monthly MCDO categories."""
import csv
from hashlib import sha256
from io import StringIO
from pathlib import PurePath
import re

from mcdo.monthly import ASSETS, AssetPosition, period_dates

ASSET_COLUMNS = (
    'Division', 'Position date', 'Category', 'Registered', 'Leased', 'Newly created',
)


def read_asset_counts(period: str, filename: str, content: str) -> dict:
    """Import an explicit category table prepared from the two IREPS reports."""
    _, _, month_end, _ = period_dates(period)
    required_date = month_end.isoformat()
    reader = csv.DictReader(StringIO(content.removeprefix('\ufeff')), strict=True)
    if tuple(reader.fieldnames or ()) != ASSET_COLUMNS:
        raise ValueError('Use the six columns shown in the MCDO asset import template.')
    assets = {}
    for line, row in enumerate(reader, 2):
        if None in row or any(value is None for value in row.values()):
            raise ValueError(f'CSV row {line}: expected six fields.')
        if row['Division'].strip().upper() != 'SBC':
            raise ValueError(f'CSV row {line}: division must be SBC.')
        if row['Position date'].strip() != required_date:
            raise ValueError(f'CSV row {line}: use the month-end position date {required_date}.')
        category = row['Category'].strip()
        if category not in ASSETS or category in assets:
            raise ValueError(f'CSV row {line}: unknown or repeated MCDO asset category.')
        counts = [row[field].strip() for field in ASSET_COLUMNS[3:]]
        if any(not re.fullmatch(r'[0-9]{1,7}', count) for count in counts):
            raise ValueError(f'CSV row {line}: give all three counts as whole numbers, with explicit zeros.')
        registered, leased, newly_created = map(int, counts)
        if leased > registered or newly_created > registered:
            raise ValueError(f'CSV row {line}: leased or newly created count exceeds registered.')
        assets[category] = AssetPosition(registered=registered, leased=leased,
                                        newly_created=newly_created).model_dump()
    missing = [category for category in ASSETS if category not in assets]
    if missing:
        raise ValueError('Missing asset categories: ' + ', '.join(missing) + '.')
    name = PurePath(filename.replace('\\', '/')).name
    if not name.lower().endswith('.csv') or not name.isprintable():
        raise ValueError('Choose a CSV file.')
    return {'asset_position_date': required_date, 'assets': assets, 'assets_verified': False,
            'asset_source': f'Imported dated SBC asset count table {name}; SHA256 {sha256(content.encode()).hexdigest()}.'}
