"""Monthly MCDO completion, immutable history and Excel downloads."""
import csv
from datetime import datetime
from io import StringIO
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from api_utils import envelope
from database import SessionLocal
from models import McdoMonthlyPeriod, McdoMonthlyVersion, utcnow
from publicity_earnings import read_ledger
from mcdo.auth import administrator
from mcdo.asset_reports import ASSET_COLUMNS, read_asset_counts
from mcdo.monthly import ASSETS, MonthlyConfiguration, calculate, export_workbook, filename, period_dates
from mcdo.reference import parse_reference
from mcdo.action_plan import ActionEvidence, export as export_action, months as action_months, validate as validate_action

router = APIRouter(prefix='/api/mcdo/monthly', tags=['Monthly MCDO'])


def today():
    return datetime.now(ZoneInfo('Asia/Kolkata')).date()


def checked_period(period):
    try:
        return period_dates(period)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


def version_info(row):
    return {'id': row.id, 'version': row.version, 'created_at': row.created_at.isoformat(),
            'fingerprint': row.fingerprint, 'filename': filename(row.snapshot, row.version)}


def versions(session, period):
    return session.scalars(select(McdoMonthlyVersion).where(McdoMonthlyVersion.period == period)
                           .order_by(McdoMonthlyVersion.version.desc())).all()


def report_state(session, period, rows, source):
    draft = session.get(McdoMonthlyPeriod, period)
    saved = versions(session, period)
    if saved and saved[0].snapshot.get('origin')=='supplied_reference' and draft and draft.configuration==saved[0].snapshot['configuration']:
        return {**{k: v for k, v in saved[0].snapshot.items() if k != 'action_plan_evidence'}, 'status':'Ready to Download','revision':draft.revision,
                'versions':[version_info(v) for v in saved],'asset_categories':ASSETS}
    report = calculate(period, rows, source, draft.configuration if draft else {}, today())
    if saved and report['fingerprint'] == saved[0].fingerprint:
        report['status'] = 'Ready to Download'
    elif saved and report['status'] == 'Ready to Complete':
        report['status'] = 'Revision Ready'
    return {**report, 'revision': draft.revision if draft else 0,
            'versions': [version_info(v) for v in saved], 'asset_categories': ASSETS}


@router.get('')
def list_months(year: str | None = Query(None, pattern=r'^20\d{2}-\d{2}$')):
    with SessionLocal() as session:
        rows, source = read_ledger(session)
        years = {r['financial_year'] for r in rows}
        for period in session.scalars(select(McdoMonthlyPeriod.period)):
            years.add(checked_period(period)[3])
        now = today()
        y = now.year if now.month >= 4 else now.year - 1
        years.add(f'{y}-{(y+1)%100:02d}')
        selected = year or max(years)
        if int(selected[5:]) != (int(selected[:4])+1)%100:
            raise HTTPException(422, 'Invalid financial year.')
        months = []
        for m in list(range(4,13)) + [1,2,3]:
            period = f'{int(selected[:4]) + (m < 4)}-{m:02d}'
            state = report_state(session, period, rows, source)
            months.append({k: state[k] for k in ('period','month_name','status','pending','issues','versions')})
        return envelope({'years': sorted(years | {selected}), 'selected_year': selected, 'months': months})


@router.get('/{period}')
def get_month(period: str):
    checked_period(period)
    with SessionLocal() as session:
        rows, source = read_ledger(session)
        report = report_state(session, period, rows, source)
        if report['versions']:
            row = action_evidence_version(session, period)
            _, issue, _ = action_months(period)
            report['action_plan'] = {'issue_month': issue.strftime('%B %Y'),
                                     'verified': row is not None}
        return envelope(report)


class SaveDraft(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expected_revision: int = Field(ge=0)
    configuration: MonthlyConfiguration


class AssetImport(BaseModel):
    model_config = ConfigDict(extra='forbid')
    filename: str = Field(min_length=1, max_length=160)
    csv_text: str = Field(min_length=1, max_length=8000)


@router.post('/{period}/asset-import', dependencies=[Depends(administrator)])
def asset_import(period: str, payload: AssetImport):
    checked_period(period)
    try:
        return envelope(read_asset_counts(period, payload.filename, payload.csv_text))
    except (ValueError, csv.Error) as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get('/{period}/asset-template')
def asset_template(period: str):
    _, _, end, _ = checked_period(period)
    stream = StringIO()
    writer = csv.writer(stream)
    writer.writerow(ASSET_COLUMNS)
    writer.writerows(('SBC', end.isoformat(), category, '', '', '') for category in ASSETS)
    return Response(content=stream.getvalue(), media_type='text/csv',
                    headers={'Content-Disposition': f'attachment; filename="SBC_IREPS_Assets_{period}.csv"'})


@router.post('/{period}/draft', dependencies=[Depends(administrator)])
def save_draft(period: str, payload: SaveDraft):
    checked_period(period)
    with SessionLocal.begin() as session:
        draft = session.scalar(select(McdoMonthlyPeriod).where(McdoMonthlyPeriod.period == period).with_for_update())
        if not draft:
            # Database uniqueness also protects first-time creation races.
            if payload.expected_revision != 0:
                raise HTTPException(409, 'This month changed. Reload before saving.')
            draft = McdoMonthlyPeriod(period=period, revision=0, configuration={})
            try:
                with session.begin_nested():
                    session.add(draft)
                    session.flush()
            except IntegrityError:
                raise HTTPException(409, 'Another operator started this month. Reload before saving.') from None
        if draft.revision != payload.expected_revision:
            raise HTTPException(409, 'Another operator changed this month. Reload before saving.')
        draft.configuration = payload.configuration.model_dump(mode='json')
        draft.revision += 1
        draft.updated_at = utcnow()
        session.flush()
        rows, source = read_ledger(session)
        return envelope(report_state(session, period, rows, source))


class CompleteMonth(BaseModel):
    model_config = ConfigDict(extra='forbid')
    fingerprint: str = Field(pattern=r'^[a-f0-9]{64}$')


class SuppliedReference(BaseModel):
    model_config = ConfigDict(extra='forbid')
    filename: str = Field(min_length=1,max_length=200)
    workbook_base64: str = Field(min_length=1,max_length=1400000)


def save_completed_report(session, report, saved):
    existing = next((row for row in saved if row.fingerprint == report['fingerprint']), None)
    if existing:
        return version_info(existing)
    version = saved[0].version + 1 if saved else 1
    row = McdoMonthlyVersion(id=str(uuid4()), period=report['period'], version=version,
                            fingerprint=report['fingerprint'], snapshot=report,
                            workbook=export_workbook(report, version), created_at=utcnow())
    session.add(row)
    session.flush()
    return version_info(row)


def refresh_closed_month(session, checked_on):
    """Use the verified ledger and the saved, dated monthly inputs."""
    from datetime import timedelta

    period = (checked_on.replace(day=1) - timedelta(days=1)).strftime('%Y-%m')
    draft = session.scalar(select(McdoMonthlyPeriod).where(McdoMonthlyPeriod.period == period).with_for_update())
    saved = versions(session, period)
    if (draft and saved and saved[0].snapshot.get('origin') == 'supplied_reference'
            and draft.configuration == saved[0].snapshot['configuration']):
        return {'period': period, 'status': 'Ready to Download', 'workbook': version_info(saved[0])}
    rows, source = read_ledger(session)
    report = calculate(period, rows, source, draft.configuration if draft else {}, checked_on)
    if report['pending'] or report['issues']:
        return {key: report[key] for key in ('period', 'status', 'pending', 'issues')}
    return {'period': period, 'status': 'Ready to Download',
            'workbook': save_completed_report(session, report, saved)}


@router.post('/{period}/reference', dependencies=[Depends(administrator)])
def import_reference(period: str, payload: SuppliedReference):
    import base64
    checked_period(period)
    try:
        content=base64.b64decode(payload.workbook_base64,validate=True)
        report=parse_reference(content,payload.filename,period)
    except Exception as exc:
        raise HTTPException(422,'The supplied MCDO could not be read: '+str(exc)[:300]) from exc
    with SessionLocal.begin() as session:
        draft=session.scalar(select(McdoMonthlyPeriod).where(McdoMonthlyPeriod.period==period).with_for_update())
        if draft is None:
            draft=McdoMonthlyPeriod(period=period,revision=0,configuration={})
            session.add(draft);session.flush()
        saved=versions(session,period)
        existing=next((v for v in saved if v.fingerprint==report['fingerprint']),None)
        if existing:return envelope(version_info(existing))
        draft.configuration=report['configuration'];draft.revision+=1;draft.updated_at=utcnow()
        row=McdoMonthlyVersion(id=str(uuid4()),period=period,version=saved[0].version+1 if saved else 1,
                              fingerprint=report['fingerprint'],snapshot=report,workbook=content,created_at=utcnow())
        session.add(row);session.flush()
        return envelope(version_info(row))


@router.post('/{period}/complete', dependencies=[Depends(administrator)])
def complete_month(period: str, payload: CompleteMonth):
    checked_period(period)
    with SessionLocal.begin() as session:
        draft = session.scalar(select(McdoMonthlyPeriod).where(McdoMonthlyPeriod.period == period).with_for_update())
        if not draft:
            raise HTTPException(409, 'Save and validate the monthly inputs first.')
        rows, source = read_ledger(session)
        report = calculate(period, rows, source, draft.configuration, today())
        if report['fingerprint'] != payload.fingerprint:
            raise HTTPException(409, 'Source data or monthly inputs changed. Reload and validate again.')
        saved = versions(session, period)
        if report['issues'] or report['pending']:
            raise HTTPException(422, '; '.join(report['issues'] + report['pending']))
        return envelope(save_completed_report(session, report, saved))


@router.get('/{period}/download/{version_id}')
def download_month(period: str, version_id: str):
    checked_period(period)
    with SessionLocal() as session:
        row = session.get(McdoMonthlyVersion, version_id)
        if not row or row.period != period:
            raise HTTPException(404, 'Completed monthly report not found.')
        return Response(content=row.workbook,
                        media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                        headers={'Content-Disposition': f'attachment; filename="{filename(row.snapshot,row.version)}"',
                                 'Cache-Control': 'no-store'})

def action_evidence_version(session, period):
    return next((row for row in versions(session, period)
                 if 'action_plan_evidence' in row.snapshot), None)


@router.post('/{period}/action-plan', dependencies=[Depends(administrator)])
def save_action_evidence(period: str, evidence: ActionEvidence):
    checked_period(period)
    try:
        validate_action(period, evidence, today())
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    with SessionLocal.begin() as session:
        session.scalar(select(McdoMonthlyPeriod).where(McdoMonthlyPeriod.period == period).with_for_update())
        saved = versions(session, period)
        if not saved:
            raise HTTPException(409, 'Complete the monthly MCDO Excel first.')
        latest = saved[0]
        latest.snapshot = {**latest.snapshot, 'action_plan_evidence': evidence.model_dump(mode='json')}
    return envelope({'status': 'Ready to Download'})


@router.get('/{period}/action-plan')
def download_action_plan(period: str):
    checked_period(period)
    with SessionLocal() as session:
        if not versions(session, period):
            raise HTTPException(404, 'Complete the monthly MCDO Excel first.')
        row = action_evidence_version(session, period)
        data = ActionEvidence.model_validate(row.snapshot['action_plan_evidence']) if row else None
        name, content = export_action(period, data)
    return Response(content, media_type='application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                    headers={'Content-Disposition': f'attachment; filename="{name}"', 'Cache-Control': 'no-store'})
