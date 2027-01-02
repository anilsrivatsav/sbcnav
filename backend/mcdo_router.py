"""MCDO: browser-authenticated IREPS evidence → Sheets → Oracle ledger."""
import base64
import os
import threading
from collections import Counter
from datetime import date, datetime, timezone, timedelta
from typing import Literal
from pydantic import BaseModel, ConfigDict
from uuid import uuid4
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Query, Body
from sqlalchemy import select, text
from database import SessionLocal, engine
from models import McdoSyncRun, ContractRegistryContract
from api_utils import envelope
from mcdo.core import actual, entered, key, day, master_contract_key, relevant, invoice, contract_terms, latest_recorded_date
from mcdo.planner import main_plan, pending_master_schedule
from mcdo.checkpoint import compatible, pending, seven_day_failures
from mcdo.sheets_api import Sheets, SOURCES, computed_workbook
from mcdo.auth import administrator, issue_session
from mcdo.eauction import live_schedule, save_schedule
from mcdo.deadlines import deadline_lists
from publicity_earnings import parse_workbook, read_ledger, dashboard, apply_import
from contract_registry import import_eauction_workbook, list_registry_contracts

router = APIRouter(prefix='/api/mcdo', tags=['MCDO'])

@router.get('/workflow')
def workflow_readiness():
    with SessionLocal() as session:
        session.execute(select(ContractRegistryContract.ireps_checked_at).limit(1)).first()
    return envelope({'full_contract_reconciliation': True, 'incremental_updates': True, 'monthly_workbook': True, 'separate_mers_update': True})

@router.post('/session',dependencies=[Depends(administrator)])
def start_session():
    return envelope(issue_session())

@router.get('/session',dependencies=[Depends(administrator)])
def session_status():
    return envelope({'authenticated':True})

@router.get('/eauction',dependencies=[Depends(administrator)])
def eauction_rows():
    return envelope(live_schedule())

@router.post('/eauction',dependencies=[Depends(administrator)])
def eauction_save(payload:dict=Body(...)):
    return envelope(save_schedule(payload))
CATEGORIES = ['Advertising','Misc-Static-Services','Misc-Mobile-Services','ATM/DBU/Banking e-Lobby','PMBJK','Parking','Hybrid NFR']
_worker_lock = threading.Lock()
_invalidate_cache = lambda: None

def configure_cache_invalidator(callback):
    global _invalidate_cache
    _invalidate_cache=callback

def today():
    from zoneinfo import ZoneInfo
    return datetime.now(ZoneInfo('Asia/Kolkata')).date()

def find_run(session, run_id, lock=False):
    stmt=select(McdoSyncRun).where(McdoSyncRun.run_id==run_id)
    if lock: stmt=stmt.with_for_update()
    row=session.execute(stmt).scalar_one_or_none()
    if not row:raise HTTPException(404,'Sync run not found.')
    return row

def public_run(row):
    return {'run_id':row.run_id,'state':row.state,'mode':row.payload.get('mode','ireps'),'created_at':row.created_at,'updated_at':row.updated_at,'summary':row.payload.get('plan',{}).get('summary',{}),'warnings':row.payload.get('warnings',[]),'result':row.result,'error':row.error,'overdue':row.payload.get('overdue',[]),'evidence_verified':'plan' in row.payload,'pause_requested':row.payload.get('pause_requested',False)}

def bridge_config(row):
    before=row.payload['before']
    invoices=[str(actual(r[19])) for r in before['earnings']['grid'] if len(r)>19 and str(actual(r[19])).startswith('ES')]
    due={key(actual(r[2])):actual(r[17]) for r in before['master']['grid'][1:] if len(r)>17 and actual(r[2]) and actual(r[17])}
    master_contracts = sorted({k for r in before['master']['grid'][1:]
                               if (k := master_contract_key(r)) and not pending_master_schedule(r)})
    watch = []
    for r in before['master']['grid'][1:]:
        k = master_contract_key(r)
        if not k:
            continue
        watch.append({'contract': str(actual(r[2])), 'status': str(actual(r[10])),
                      'dues': [actual(c) for c in r[17:36] if actual(c) != ''],
                      'pending': pending_master_schedule(r)})
    return {'run_id':row.run_id,'start':row.payload['start'],'end':row.payload['end'],'categories':CATEGORIES,'existing_invoices':invoices,'known_due':due,'master_contracts':master_contracts,
            'master_watch': watch, 'contracts_since': row.payload.get('contracts_since', row.payload['start']),
            'scan_mode': row.payload.get('scan_mode', 'full'),
            'full_contract_reconciliation': row.payload.get('scan_mode', 'full') == 'full'}


def latest_completed_ireps(session):
    # Order using small columns first. Filtering on payload in the main query
    # would read every completed run's saved Sheets snapshots before sorting.
    completed = session.execute(select(McdoSyncRun.run_id, McdoSyncRun.updated_at)
                                .where(McdoSyncRun.state == 'complete')
                                .order_by(McdoSyncRun.updated_at.desc())).all()
    payload = McdoSyncRun.payload
    for run_id, updated_at in completed:
        end, mode, invoices = session.execute(select(
            payload['end'].as_string(), payload['mode'].as_string(),
            payload['plan']['summary']['new_invoices']
        ).where(McdoSyncRun.run_id == run_id)).one()
        if end and mode in (None, 'ireps'):
            return {'through': end, 'verified_at': updated_at.isoformat(), 'new_invoices': invoices}
    return None


@router.get('')
def mcdo(year: str | None=Query(None,pattern=r'^20\d{2}-\d{2}$')):
    with SessionLocal() as session:
        rows,source=read_ledger(session)
        latest_report = session.scalar(select(McdoSyncRun.result).where(McdoSyncRun.state == 'complete')
                                       .order_by(McdoSyncRun.updated_at.desc()).limit(1))
        last_verified_check = latest_completed_ireps(session)
    data=dashboard(rows,source,year)
    contracts = list_registry_contracts()
    counts = Counter(row['status'] for row in contracts if row['source']['system'] == 'e_auction')
    return envelope({'stage_controls':True,'earnings':data,'last_verified_check':last_verified_check,
                     'report_update': (latest_report or {}).get('monthly_report'),
                     'contracts':dict(counts),'deadlines':deadline_lists(contracts,today()),'sources':SOURCES,'configured':bool(os.getenv('MCDO_GOOGLE_CREDENTIALS')) and len(os.getenv('MCDO_ADMIN_TOKEN',''))>=32,'authentication':'IREPS digital-token sign-in in your browser'})

class BeginRun(BaseModel):
    model_config = ConfigDict(extra='forbid')
    scan_mode: Literal['incremental', 'full'] = 'incremental'
    mode: Literal['ireps', 'mers'] = 'ireps'


@router.post('/runs',dependencies=[Depends(administrator)])
def begin_run(options: BeginRun = Body(default=BeginRun())):
    sheets=Sheets()
    if options.mode == 'mers':
        asof = today()
        row = McdoSyncRun(run_id=str(uuid4()), state='awaiting_ireps', payload={
            'mode': 'mers', 'end': asof.strftime('%d/%m/%Y'),
            'before': {'earnings': sheets.read('earnings')},
        }, result={})
        with SessionLocal.begin() as session:
            session.add(row)
            session.flush()
            return envelope({**public_run(row), 'connector': {'end': row.payload['end']}})
    before={name:sheets.read(name) for name in SOURCES}
    latest=latest_recorded_date(before['earnings']['grid'])
    if latest>today():raise HTTPException(422,'Latest invoice is future-dated; review Main Sheet before syncing.')
    # The last successful IREPS check covers contract discovery as well as receipts.
    # A seven-day overlap includes recently published/backdated awards; invoice IDs deduplicate.
    with SessionLocal() as session:
        previous = latest_completed_ireps(session)
        covered = day(previous['through']) if previous else latest - timedelta(days=90)
    since = min(covered, today()) - timedelta(days=7)
    row=McdoSyncRun(run_id=str(uuid4()),state='awaiting_ireps',payload={'before':before,'start':latest.strftime('%d/%m/%Y'),'end':today().strftime('%d/%m/%Y'),
        'scan_mode':options.scan_mode, 'contracts_since':since.strftime('%d/%m/%Y')},result={})
    with SessionLocal.begin() as session:
        session.add(row);session.flush()
        result={**public_run(row),'connector':bridge_config(row)}
    return envelope(result)

@router.get('/runs',dependencies=[Depends(administrator)])
def runs():
    with SessionLocal() as session:
        if session.get_bind().dialect.name == 'postgresql':
            # Awaiting runs contain input snapshots only. Read the compact
            # history fields in a single JSON pass for other states.
            rows = session.execute(text("""
                WITH recent AS MATERIALIZED (
                    SELECT run_id, state, created_at, updated_at, result, error, payload
                    FROM mcdo_sync_runs ORDER BY created_at DESC, run_id DESC LIMIT 20
                )
                SELECT r.run_id, r.state, r.created_at, r.updated_at, r.result, r.error,
                       m.mode, m.plan->'summary' AS summary, m.warnings, m.overdue,
                       m.pause_requested, m.plan IS NOT NULL AS evidence_verified
                FROM recent r
                CROSS JOIN LATERAL json_to_record(
                    CASE WHEN r.state = 'awaiting_ireps' THEN json_build_object('mode',r.payload->>'mode') ELSE r.payload END
                ) AS m(mode text, plan json, warnings json, overdue json, pause_requested boolean)
                ORDER BY r.created_at DESC, r.run_id DESC
            """)).mappings()
        else:
            rows = [public_run(row) for row in session.scalars(select(McdoSyncRun)
                    .order_by(McdoSyncRun.created_at.desc(), McdoSyncRun.run_id.desc()).limit(20))]
        result=[]
        for row in rows:
            item=dict(row)
            for name,default in (('mode','ireps'),('summary',{}),('warnings',[]),
                                 ('overdue',[]),('pause_requested',False)):
                if item[name] is None:item[name]=default
            item['pause_requested']=bool(item['pause_requested'])
            result.append(item)
        return envelope(result)

@router.get('/runs/{run_id}',dependencies=[Depends(administrator)])
def get_run(run_id:str):
    with SessionLocal() as session:return envelope(public_run(find_run(session,run_id)))

def evidence_plan(payload, evidence):
    if payload.get('mode') == 'mers':
        from mcdo.mers import reconcile
        plan = {'earnings': [], 'formats': [], 'status': [], 'summary': {'earnings_amount': 0}}
        return reconcile(plan, payload['before']['earnings']['grid'], evidence.get('mers'), payload['end'])
    # The connector sends business evidence only. No session cookies, passwords or PINs.
    if set(evidence.get('completed_categories',[]))!=set(CATEGORIES):
        raise ValueError('IREPS category scan is incomplete; no spreadsheet writes were planned.')
    if evidence.get('start')!=payload['start'] or evidence.get('end')!=payload['end']:
        raise ValueError('IREPS scan date range differs from this preview.')
    statuses={}
    for item in evidence.get('contracts',[]):
        if not relevant(item['category']):continue
        k=key(item['contract'])
        if k in statuses and statuses[k]!=item:raise ValueError('Conflicting IREPS contract records.')
        statuses[k]=item
    if not statuses:raise ValueError('IREPS contract list is empty; check the authenticated account.')
    payments=[];paid_due={};seen={}
    for record in evidence.get('payments',[]):
        if not relevant(record['category']):continue
        inv=record['invoice']
        if inv in seen:
            if seen[inv]!=record:raise ValueError('Conflicting IREPS invoices.')
            continue
        seen[inv]=record
        if float(record['total'])>0:
            paid_due.setdefault(key(record['contract']),set()).add(day(record['due']))
        if not day(payload['start'])<=day(record['paid'])<=day(payload['end']):continue
        encoded=evidence.get('pdfs',{}).get(inv)
        if not encoded:continue
        pdf=base64.b64decode(encoded,validate=True)
        if len(pdf)>8*1024*1024 or not pdf.startswith(b'%PDF'):raise ValueError('Invalid or oversized invoice PDF.')
        payments.append(invoice(pdf,record))
    existing={str(actual(r[19])) for r in payload['before']['earnings']['grid'] if len(r)>19}
    needed={r['invoice'] for r in seen.values() if day(payload['start'])<=day(r['paid'])<=day(payload['end']) and r['invoice'] not in existing}
    if not needed.issubset({p['invoice'] for p in payments}):raise ValueError('A new collected invoice has no verified PDF.')
    terms={}
    for k,record in evidence.get('terms',{}).items():
        k=key(k)
        if k not in statuses:raise ValueError('Contract agreement is absent from the official list.')
        item=contract_terms(record['text'],record['schedule'],statuses[k]['contract'],statuses[k]['status'])
        item['paid_dates']=sorted(paid_due.get(k,set()))
        terms[k]=item
    required={key(p['contract']) for p in payments}
    for r in payload['before']['master']['grid'][1:]:
        if len(r)>17 and actual(r[2]) and actual(r[17]):
            k=key(actual(r[2]))
            if day(actual(r[17])) in paid_due.get(k,set()):required.add(k)
    if not required.issubset(terms):raise ValueError('Official agreement/schedule evidence is missing for a paid installment.')
    # Awards can reach the register before their first invoice. Only agreements
    # from a complete inventory can create these additional Master rows.
    inventory = evidence.get('contract_reconciliation') or evidence.get('contract_updates') or {}
    existing_contracts = {k for r in payload['before']['master']['grid'][1:] if (k := master_contract_key(r))}
    pending_schedules = {k for r in payload['before']['master']['grid'][1:]
                         if (k := master_contract_key(r)) and pending_master_schedule(r)}
    lookup = {key(item['contract']):item for item in inventory.get('contracts',[])}
    statuses.update({k:record for k,record in lookup.items() if k in existing_contracts})
    paid_by_contract = {}
    for record in inventory.get('payments',[]):
        try:
            if float(str(record['total']).replace(',','')) > 0:
                paid_by_contract.setdefault(key(record['contract']), set()).add(day(record['due']))
        except ValueError:
            # Missing due dates cannot establish which installment was paid.
            continue
    for k, detail in inventory.get('details',{}).items():
        record = lookup.get(k)
        if not record or (k in existing_contracts and k not in pending_schedules) or k in terms or not detail.get('agreement'):
            continue
        category = record['category']
        if not (relevant(category) or category.startswith('Pay and Use - Lounges / Waiting / Retiring / Cloak Rooms')):
            continue
        if key(record['status']) != 'LIVE' or day(record['end']) < day(payload['end']):
            continue
        try:
            item = contract_terms(detail['agreement'],detail['schedule'],record['contract'],record['status'])
        except ValueError as exc:
            evidence.setdefault('warnings',[]).append(f"Master agreement needs review for {record['contract']}: {exc}")
            continue
        statuses[k] = record
        item['allow_schedule_preview'] = True
        item['paid_dates'] = sorted(paid_by_contract.get(k, set()))
        terms[k] = item
    payments.sort(key=lambda p:(day(p['paid']),p['invoice']))
    plan=main_plan(payload['before']['earnings']['grid'],payload['before']['master']['grid'],payments,terms,statuses,evidence.get('failures',[]),payload['end'])
    return plan

@router.post('/runs/{run_id}/evidence',dependencies=[Depends(administrator)])
async def submit_evidence(run_id:str,request:Request):
    raw=await request.body()
    if len(raw)>32*1024*1024:raise HTTPException(413,'IREPS evidence exceeds 32 MB.')
    import json
    try:evidence=json.loads(raw)
    except (ValueError,UnicodeError):raise HTTPException(422,'Invalid evidence JSON.')
    if not isinstance(evidence,dict):raise HTTPException(422,'Evidence must be a JSON object.')
    with SessionLocal.begin() as session:
        row=find_run(session,run_id,True)
        if row.state!='awaiting_ireps':raise HTTPException(409,'This run is no longer awaiting IREPS evidence.')
        if evidence.get('run_id')!=run_id:raise HTTPException(422,'IREPS evidence belongs to a different update run.')
        lifecycle_evidence = evidence.get('contract_reconciliation') if row.payload.get('mode') != 'mers' else None
        try:
            if lifecycle_evidence is not None:
                from contract_lifecycle import validate_evidence
                validate_evidence(lifecycle_evidence)
                if lifecycle_evidence.get('asof') != row.payload['end']:
                    raise ValueError('Contract verification date differs from the earnings update date.')
            plan=evidence_plan(row.payload,evidence)
        except (ValueError,KeyError,TypeError,RuntimeError) as exc:raise HTTPException(422,str(exc)) from exc
        row.payload={**row.payload,'plan':plan,'warnings':evidence.get('warnings',[]),'overdue':seven_day_failures(plan['status'],row.payload['end'])}
        if lifecycle_evidence is not None:
            row.payload = {**row.payload, 'contract_reconciliation': lifecycle_evidence}
        row.state='preview_ready'
        return envelope(public_run(row))

def checkpoint(run_id,state,result=None,error=None):
    with SessionLocal.begin() as session:
        row=find_run(session,run_id,True);row.state=state;row.error=error
        if result is not None:row.result=result
        row.updated_at=datetime.now(timezone.utc)

def import_sources(snapshots):
    master=computed_workbook('master',snapshots['master'])
    earnings=computed_workbook('earnings',snapshots['earnings'])
    parsed=parse_workbook(earnings)  # validate both complete sources before any DB import
    from contract_registry import parse_eauction_workbook
    contracts=parse_eauction_workbook(master)
    if not contracts or not parsed['rows']:raise RuntimeError('Source exports are empty; import refused.')
    result=import_eauction_workbook(master,source_file='Google Sheets: Master E Auction')
    earnings_result=import_earnings(parsed)
    with SessionLocal() as session:
        registry={r.contract_number:r for r in session.execute(select(ContractRegistryContract).where(ContractRegistryContract.source_system=='e_auction')).scalars()}
        for source in contracts:
            live=registry.get(source['contract_number'])
            fields = ('policy_code', 'category')
            if live and not live.ireps_checked_at:
                fields += ('status','period_start','period_end')
            if not live or any(getattr(live,k)!=source[k] for k in fields):
                raise RuntimeError('Oracle contract verification failed; resume the saved run.')
            for field in ('annual_license_fee','quarterly_license_fee','total_contract_value','additional_license_fee'):
                a,b=getattr(live,field),source[field]
                if (a is None)!=(b is None) or (a is not None and abs(float(a)-float(b))>=0.01):
                    raise RuntimeError('Oracle contract amount verification failed; resume the saved run.')
    return {'contracts':result, **earnings_result}


def import_earnings(parsed):
    if not parsed['rows']:
        raise RuntimeError('Earnings export is empty; import refused.')
    with SessionLocal.begin() as session:
        ledger=apply_import(session,parsed,'Google Sheets: Earnings Master / Main Sheet')
    with SessionLocal() as session:
        persisted,_=read_ledger(session)
    if len(persisted)!=len(parsed['rows']):raise RuntimeError('Oracle earnings row count did not verify.')
    _invalidate_cache()
    return {'earnings':ledger,'earnings_rows':len(parsed['rows'])}

def apply_worker(run_id,only_database=False):
    # One source writer across gunicorn processes; connection-scoped advisory lock.
    with _worker_lock, engine.connect() as connection:
        locked=False
        try:
            if engine.dialect.name=='postgresql':
                locked=connection.execute(text('SELECT pg_try_advisory_lock(74281031)')).scalar()
                if not locked:raise RuntimeError('Another MCDO update is running; resume after it finishes.')
            with SessionLocal() as session:
                row=find_run(session,run_id);payload=row.payload;result=dict(row.result)
            mers_only=payload.get('mode')=='mers'
            sources=('earnings',) if mers_only else SOURCES
            first_stage=5 if only_database or result.get('master_verified') or (mers_only and result.get('earnings_verified')) else 4 if result.get('earnings_verified') else 3
            if stop_at_checkpoint(run_id,first_stage,result):return
            result['active_stage']=first_stage
            checkpoint(run_id,'applying',result)
            sheets=Sheets()
            if not only_database:
                if payload['end']!=today().strftime('%d/%m/%Y'):raise RuntimeError('This preview is from an earlier day. Start a fresh check.')
                # Check each target workbook before the first write.
                current={name:sheets.read(name) for name in sources}
                for name in sources:
                    compatible(payload['before'][name]['grid'],current[name]['grid'],payload['plan'][name],SOURCES[name]['columns'])
                for name in sources:
                    stage=3 if name=='earnings' else 4
                    if result.get(name+'_verified'):continue
                    if stop_at_checkpoint(run_id,stage,result):return
                    result['active_stage']=stage
                    checkpoint(run_id,'applying',result)
                    current[name]=sheets.read(name)
                    compatible(payload['before'][name]['grid'],current[name]['grid'],payload['plan'][name],SOURCES[name]['columns'])
                    todo=pending(payload['plan'][name],current[name]['grid'])
                    status_plan=None if mers_only else payload['plan']['status']
                    sheets.patches(name,current[name],todo,payload['plan']['formats'],status_plan)
                    verified=sheets.read(name)
                    compatible(payload['before'][name]['grid'],verified['grid'],payload['plan'][name],SOURCES[name]['columns'])
                    if pending(payload['plan'][name],verified['grid']):raise RuntimeError(name+' sheet values did not verify. Resume this saved run.')
                    if status_plan is not None:
                        status=sheets.read(name,'IREPS Status Sync',10)
                        if pending([(1,1,status_plan)],status['grid']):raise RuntimeError(name+' IREPS status report did not verify.')
                    result[name+'_verified']=True
                    checkpoint(run_id,'applying',result)
            if stop_at_checkpoint(run_id,5,result):return
            result['active_stage']=5
            checkpoint(run_id,'applying',result)
            snapshots={name:sheets.read(name) for name in sources}
            if not only_database:
                for name in sources:
                    compatible(payload['before'][name]['grid'],snapshots[name]['grid'],payload['plan'][name],SOURCES[name]['columns'])
                    if pending(payload['plan'][name],snapshots[name]['grid']):raise RuntimeError('A sheet changed before DB import; review the saved run.')
            if stop_at_checkpoint(run_id,5,result):return
            if mers_only:
                result['database']=import_earnings(parse_workbook(computed_workbook('earnings',snapshots['earnings'])))
            else:
                result['database']=import_sources(snapshots)
            with SessionLocal.begin() as session:
                from mcdo_monthly_router import refresh_closed_month
                if payload.get('contract_reconciliation'):
                    from contract_lifecycle import reconcile
                    result['contract_reconciliation'] = reconcile(session, payload['contract_reconciliation'])
                result['monthly_report'] = refresh_closed_month(session, today())
            _invalidate_cache()
            result.pop('active_stage',None)
            checkpoint(run_id,'complete',result)
        except Exception as exc:
            checkpoint(run_id,'needs_review',error=str(exc))
        finally:
            if locked:connection.execute(text('SELECT pg_advisory_unlock(74281031)'))

def stop_at_checkpoint(run_id,stage,result):
    with SessionLocal.begin() as session:
        row=find_run(session,run_id,True)
        if row.payload.get('pause_requested') or stage>row.payload.get('through_stage',5):
            row.state='paused';row.result={**result,'active_stage':None}
            row.updated_at=datetime.now(timezone.utc)
            return True
    return False


@router.post('/runs/{run_id}/pause',dependencies=[Depends(administrator)])
def pause_run(run_id:str):
    with SessionLocal.begin() as session:
        row=find_run(session,run_id,True)
        if row.state!='applying':raise HTTPException(409,'Only an active sheet or Oracle step can be paused.')
        row.payload={**row.payload,'pause_requested':True}
        return envelope(public_run(row))


@router.post('/runs/{run_id}/apply',dependencies=[Depends(administrator)])
def apply(run_id:str,tasks:BackgroundTasks,control:dict=Body(default={})):
    with SessionLocal.begin() as session:
        row=find_run(session,run_id,True)
        if row.state not in ('preview_ready','needs_review','paused'):raise HTTPException(409,'Only a verified preview, paused or interrupted run can be applied.')
        only_database=row.payload.get('mode')=='sheets_to_oracle'
        if not only_database and 'plan' not in row.payload:raise HTTPException(409,'A validated preview is required.')
        stage=control.get('through_stage',5)
        if type(stage) is not int or stage not in (3,4,5):raise HTTPException(422,'Choose step 3, 4 or 5.')
        if only_database and stage!=5:raise HTTPException(409,'Existing sheets import starts at Oracle step 5.')
        if 'through_stage' in control and not only_database:
            if stage>=4 and not row.result.get('earnings_verified'):raise HTTPException(409,'Complete earnings step 3 first.')
            if stage==5 and row.payload.get('mode')!='mers' and not row.result.get('master_verified'):raise HTTPException(409,'Complete Master step 4 first.')
        row.payload={**row.payload,'through_stage':stage,'pause_requested':False}
        row.state='applying';row.error=None
        row.updated_at=datetime.now(timezone.utc)
    tasks.add_task(apply_worker,run_id,only_database)
    return envelope({'run_id':run_id,'state':'applying'})

@router.post('/sync-sheets',dependencies=[Depends(administrator)])
def sync_existing_sheets(tasks:BackgroundTasks):
    row=McdoSyncRun(run_id=str(uuid4()),state='applying',payload={'mode':'sheets_to_oracle'},result={})
    with SessionLocal.begin() as session:session.add(row);session.flush();result=public_run(row)
    tasks.add_task(apply_worker,result['run_id'],True)
    return envelope(result)

@router.post('/runs/{run_id}/recover',dependencies=[Depends(administrator)])
def recover(run_id:str):
    with engine.connect() as connection:
        locked=False
        try:
            if engine.dialect.name=='postgresql':
                locked=connection.execute(text('SELECT pg_try_advisory_lock(74281031)')).scalar()
                if not locked:raise HTTPException(409,'The source updater is still running. Wait for it to finish.')
            with SessionLocal.begin() as session:
                row=find_run(session,run_id,True)
                last=row.updated_at.replace(tzinfo=timezone.utc) if row.updated_at.tzinfo is None else row.updated_at
                if row.state!='applying' or (datetime.now(timezone.utc)-last).total_seconds()<300:
                    raise HTTPException(409,'This run is still recent; wait at least five minutes before recovery.')
                row.state='needs_review';row.error='Interrupted run recovered. Review and resume the saved update.'
                return envelope(public_run(row))
        finally:
            if locked:connection.execute(text('SELECT pg_advisory_unlock(74281031)'))
