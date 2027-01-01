"""Generate the monthly SBC Action Plan from reviewed IREPS evidence."""
from collections import Counter
from copy import deepcopy
from datetime import date, timedelta
from decimal import Decimal
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from xml.etree import ElementTree as etree
from pydantic import BaseModel, ConfigDict, Field

TEMPLATE = Path(__file__).with_name('templates') / 'swr_action_plan.docx'
W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'


class EvidenceModel(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)


class Lot(EvidenceModel):
    catalogue: str = Field(min_length=1, max_length=160)
    lot: str = Field(min_length=1, max_length=200)
    day: date
    result: str = Field(pattern=r'^(Sold|Rejected|No Bids|Withdrawn|Scheduled)$')


class Award(EvidenceModel):
    reference: str = Field(min_length=1, max_length=160)
    issued: date
    commencement: date | None = None
    duration: str = Field(min_length=1, max_length=80)
    policy: str = Field(min_length=1, max_length=120)
    head: str = Field(pattern=r'^(?:Z-)?[0-9]{3}$')
    description: str = Field(min_length=1, max_length=900)
    annual: Decimal = Field(ge=0, max_digits=16, decimal_places=2)
    total: Decimal = Field(ge=0, max_digits=16, decimal_places=2)


class ActionEvidence(EvidenceModel):
    from_date: date
    through: date
    schedule_checked: date
    auction_source: str = Field(min_length=1, max_length=400)
    loa_source: str = Field(min_length=1, max_length=400)
    schedule_source: str = Field(min_length=1, max_length=400)
    lots: list[Lot] = Field(max_length=2000)
    schedule: list[Lot] = Field(max_length=2000)
    awards: list[Award] = Field(max_length=300)
    manual_awards: str = Field(default='', max_length=3000)
    consultant_progress: str = Field(default='', max_length=1500)
    nfr_measures: str = Field(default='', max_length=2000)


def months(period):
    first = date.fromisoformat(period + '-01')
    issue = (first + timedelta(days=32)).replace(day=1)
    return first, issue, (issue + timedelta(days=32)).replace(day=1)


def validate(period, data, today):
    first, issue, end = months(period)
    if today < issue or (data.from_date, data.through) != (first, issue - timedelta(days=1)):
        raise ValueError('Auction and LoA evidence must cover the entire closed reporting month.')
    if not issue <= data.schedule_checked <= today:
        raise ValueError('Provide the January or other issue-month schedule and its verification date.')
    for lots, start, stop, scheduled in ((data.lots, first, issue, False), (data.schedule, issue, end, True)):
        identities = {(row.catalogue.casefold(), row.lot.casefold()) for row in lots}
        if len(identities) != len(lots) or any(
            not start <= row.day < stop or (row.result == 'Scheduled') != scheduled
            or not row.catalogue.upper().startswith(('SBC-', 'SBC ')) for row in lots
        ):
            raise ValueError('Check the SBC catalogue and lot identities, reporting dates and outcomes.')
    if len({a.reference.casefold() for a in data.awards}) != len(data.awards) or any(
        not first <= a.issued < issue for a in data.awards
    ):
        raise ValueError('LoA references must be unique and issued during the reporting month.')


def money(amount):
    integer, _, decimals = f'{amount:.2f}'.partition('.')
    groups = [integer[-3:]]
    prefix = integer[:-3]
    while prefix:
        groups.append(prefix[-2:])
        prefix = prefix[:-2]
    return ','.join(reversed(groups)) + ('.' + decimals if decimals != '00' else '')


def export(period, data=None):
    first, issue, _ = months(period)
    draft = data is None
    suffix = '_Draft' if draft else ''
    filename = f'SBC_Action_Plan_{issue:%Y_%m}{suffix}.docx'
    output = BytesIO()
    with ZipFile(TEMPLATE) as source, ZipFile(output, 'w') as target:
        original = source.read('word/document.xml')
        namespaces = dict(event for _, event in etree.iterparse(BytesIO(original), events=['start-ns']))
        for prefix, uri in namespaces.items():
            etree.register_namespace(prefix, uri)
        root = etree.fromstring(original)
        body = root.find(W + 'body')
        tables = body.findall(W + 'tbl')

        def replace(node, value):
            texts = list(node.iter(W + 't'))
            if not texts:
                para = node.find(W + 'p')
                if para is None:
                    para = etree.SubElement(node, W + 'p')
                texts = [etree.SubElement(etree.SubElement(para, W + 'r'), W + 't')]
            texts[0].text = str(value)
            texts[0].set('{http://www.w3.org/XML/1998/namespace}space', 'preserve')
            for item in texts[1:]:
                item.text = ''

        def write(table, row, col, value):
            replace(tables[table].findall(W+'tr')[row].findall(W+'tc')[col], value)

        title = f'Action Plan for {issue:%B %Y} | Reporting period {first:%B %Y}'
        if draft:
            title += ' | Draft pending IREPS verification'
        heading = next(p for p in body.findall(W+'p') if 'For the Month' in ''.join(p.itertext()))
        replace(heading, title)
        awards = sorted(data.awards, key=lambda a: (a.issued, a.reference)) if data else []
        groups = Counter((a.policy, a.head.removeprefix('Z-')) for a in awards)
        annual = money(sum(a.annual for a in awards))
        total = money(sum(a.total for a in awards))
        counts = [sum(r.result != 'Withdrawn' for r in data.lots), sum(r.result == 'Sold' for r in data.lots),
                  len(awards), annual, total, len(data.schedule)] if data else ['Pending verification'] * 6
        for row, value in enumerate(counts, 1):
            write(0, row, 2, value)
        summary = [len(awards), ', '.join(f'{groups[k]} {k[0]}' for k in sorted(groups)),
                   ', '.join(f'{groups[k]} × {k[1]}' for k in sorted(groups)), annual, total]
        for column, value in enumerate(summary if data else ['Pending verification', '', '', '', ''], 2):
            write(1, 3, column, value)

        def award_cell(row):
            return tables[2].findall(W+'tr')[row].findall(W+'tc')[1]

        message = 'Pending IREPS verification' if draft else 'Nil'
        description_cell = award_cell(2)
        paragraphs = description_cell.findall(W+'p')
        paragraph_template = deepcopy(paragraphs[0])
        for paragraph in paragraphs:
            description_cell.remove(paragraph)
        for description in [f'{a.reference} – {a.description}' for a in awards] or [message]:
            paragraph = deepcopy(paragraph_template)
            replace(paragraph, description)
            description_cell.append(paragraph)

        def award_table(row, headers, values):
            table = award_cell(row).find(W+'tbl')
            rows = table.findall(W+'tr')
            exemplar = deepcopy(rows[0])
            if len(exemplar.findall(W+'tc')) != len(headers):
                raise ValueError('The Action Plan award table has changed.')
            for previous in rows:
                table.remove(previous)
            for index, fields in enumerate([headers, *(values or [(message, '', '', '')])]):
                current = deepcopy(exemplar)
                if index == 0:
                    properties = current.find(W+'trPr')
                    if properties is None:
                        properties = etree.Element(W+'trPr')
                        current.insert(0, properties)
                    if properties.find(W+'tblHeader') is None:
                        etree.SubElement(properties, W+'tblHeader')
                for target_cell, field in zip(current.findall(W+'tc'), fields):
                    replace(target_cell, field)
                table.append(current)

        award_table(4, ('IREPS reference', 'Award date', 'Commencement', 'Term'), [
            (a.reference, a.issued.strftime('%d-%m-%Y'),
             a.commencement.strftime('%d-%m-%Y') if a.commencement else 'Pending', a.duration)
            for a in awards
        ])
        award_table(6, ('IREPS reference', 'Annual LF (Rs.)', 'Contract value (Rs.)', 'Head'), [
            (a.reference, money(a.annual), money(a.total), a.head.removeprefix('Z-'))
            for a in awards
        ])
        write(2, 8, 1, ', '.join(f'{k[0]} ({k[1]})' for k in sorted(groups)) or message)
        write(3, 2, 1, data.manual_awards if data else '')
        write(4, 1, 1, data.consultant_progress if data else '')
        write(5, 1, 1, data.nfr_measures if data else '')
        measures = tables[5].findall(W+'tr')[1].findall(W+'tc')[1].find(W+'tbl')
        if measures is not None and not (data and data.nfr_measures):
            for empty in measures.findall(W+'tr')[2:]:
                measures.remove(empty)
        xml = etree.tostring(root, encoding='UTF-8')
        # Some prefixes occur only in mc:Ignorable and must remain declared.
        opening, separator, rest = xml.partition(b'>')
        for prefix, uri in namespaces.items():
            if prefix and b' xmlns:' + prefix.encode() + b'=' not in opening:
                opening += f' xmlns:{prefix}="{uri}"'.encode()
        for entry in source.infolist():
            content = opening + separator + rest if entry.filename == 'word/document.xml' else source.read(entry)
            target.writestr(entry, content)
    return filename, output.getvalue()
