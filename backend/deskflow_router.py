"""Password-gated browser view and authenticated desktop relay for Deskflow."""
import base64
import hashlib
import hmac
import json
import logging
import os
import secrets
import threading
import time
from datetime import datetime, timezone
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, Body, Depends, Header, HTTPException, Query, Request
from starlette.concurrency import run_in_threadpool
from sqlalchemy import select

from database import SessionLocal
from auction_lot_review import list_lots, record_lots
from mcdo.auth import administrator
from models import AuctionScheduleLink, DeskflowRelay, DeskflowWorkbookArchive
from mcdo.eauction import _category, live_schedule, save_schedule, list_holidays, save_holidays, delete_holiday
from mcdo.schedule_reconcile import reconcile_schedule
from deskflow_archive import decrypt_archive, encrypt_archive, update_archive

router = APIRouter(prefix='/api/deskflow', tags=['Deskflow'])
_attempt_lock = threading.Lock()
_attempts = []
_schedule_lock = threading.Lock()
_logger = logging.getLogger(__name__)


def _secret():
    secret = os.getenv('MCDO_ADMIN_TOKEN', '')
    if len(secret) < 32:
        raise HTTPException(503, 'Deskflow authentication is not configured.')
    return secret.encode()


def _browser(authorization: str | None = Header(None)):
    token = (authorization or '').removeprefix('Bearer ')
    try:
        prefix, payload, signature = token.split('.')
        expected = hmac.new(_secret(), payload.encode(), hashlib.sha256).hexdigest()
        claims = json.loads(base64.urlsafe_b64decode(payload + '=' * (-len(payload) % 4)))
        valid = prefix == 'deskflow' and hmac.compare_digest(signature, expected)
        valid = valid and claims.get('aud') == 'deskflow' and time.time() < claims.get('exp', 0) <= time.time() + 3600
    except (ValueError, TypeError, AttributeError, KeyError):
        valid = False
    if not valid:
        raise HTTPException(401, 'Unlock Deskflow again.')


def _row(session):
    row = session.execute(select(DeskflowRelay).where(DeskflowRelay.id == 1).with_for_update()).scalar_one_or_none()
    if row is None:
        row = DeskflowRelay(id=1, overview={}, software_update={}, command={})
        session.add(row)
        session.flush()
    return row


def _with_schedule_verification(lot, link):
    schedule = {'date': link.auction_date.isoformat(), 'status': link.status,
                'scheduleId': link.schedule_id, 'catalogueId': link.catalogue_id} if link else None
    verification = lot.get('verification')
    if not verification:
        return {**lot, 'auctionSchedule': schedule}
    checks = list(verification.get('checks', []))
    if not link:
        checks.append({'code': 'auction_schedule', 'state': 'warn', 'message': 'Link this lot to an auction schedule before final review.'})
    elif link.status != 'scheduled':
        checks.append({'code': 'auction_schedule', 'state': 'fail', 'message': f'Auction schedule is {link.status}; review the proposed value before use.'})
    elif lot.get('date', '')[:10] != schedule['date'] or _category(lot.get('category') or '') != _category(link.category or ''):
        checks.append({'code': 'auction_schedule', 'state': 'fail', 'message': 'Scheduled auction date or category does not match the collected IREPS lot.'})
    else:
        checks.append({'code': 'auction_schedule', 'state': 'pass', 'message': f"Scheduled auction {schedule['date']} matches the collected lot."})
    status = 'blocked' if any(c['state'] == 'fail' for c in checks) else 'needs_review' if any(c['state'] == 'warn' for c in checks) else 'verified'
    return {**lot, 'auctionSchedule': schedule, 'verification': {**verification, 'status': status, 'checks': checks}}


@router.post('/unlock')
def unlock(payload: dict = Body(...)):
    password = payload.get('password')
    if not isinstance(password, str) or len(password) > 256:
        raise HTTPException(400, 'Enter the Deskflow password.')
    now = time.monotonic()
    with _attempt_lock:
        _attempts[:] = [attempt for attempt in _attempts if now - attempt < 60]
        if len(_attempts) >= 30:
            raise HTTPException(429, 'Too many attempts. Try again in a minute.')
        _attempts.append(now)
    configured = os.getenv('DESKFLOW_PASSWORD', 'Antara')
    if not hmac.compare_digest(hashlib.sha256(password.encode()).digest(), hashlib.sha256(configured.encode()).digest()):
        raise HTTPException(401, 'Incorrect password.')
    expires = int(time.time()) + 3600
    claims = {'aud': 'deskflow', 'exp': expires, 'nonce': secrets.token_hex(16)}
    encoded = base64.urlsafe_b64encode(json.dumps(claims, separators=(',', ':')).encode()).decode().rstrip('=')
    signature = hmac.new(_secret(), encoded.encode(), hashlib.sha256).hexdigest()
    return {'token': f'deskflow.{encoded}.{signature}'}


@router.get('/overview', dependencies=[Depends(_browser)])
def overview():
    with SessionLocal() as session:
        row = session.get(DeskflowRelay, 1)
        data = row.overview if row else {}
        connected = _desktop_connected(row)
        links = session.scalars(select(AuctionScheduleLink)).all()
        by_lot = {}
        def updated(link):
            value = link.updated_at or datetime.min.replace(tzinfo=timezone.utc)
            return value.replace(tzinfo=value.tzinfo or timezone.utc).astimezone(timezone.utc)
        for link in links:
            if link.lot_key and (link.lot_key not in by_lot or updated(link) > updated(by_lot[link.lot_key])):
                by_lot[link.lot_key] = link
        result = {'collected_at': None, 'categories': [], 'lots': [], 'progress': {'busy': False, 'phase': 'waiting', 'message': 'Waiting for the Windows desktop companion.'}} | data
        result.pop('schedule_pdf_requests', None)
        result.pop('published_ireps_schedule', None)
        result['lots'] = [_with_schedule_verification(lot, by_lot.get(lot.get('key'))) for lot in result['lots']]
        return {**result, 'desktop_connected': connected}


@router.get('/eauction', dependencies=[Depends(_browser)])
def eauction_rows():
    return {'data': live_schedule()}


def _latest_ireps_schedule(*overviews):
    latest = None
    latest_at = datetime.min.replace(tzinfo=timezone.utc)
    for overview in overviews:
        candidates = [overview.get('published_ireps_schedule')]
        requests = overview.get('schedule_pdf_requests')
        if isinstance(requests, dict):
            candidates.extend(requests.values())
        for candidate in candidates:
            if not isinstance(candidate, dict) or candidate.get('phase') != 'ready' or not isinstance(candidate.get('lots'), list):
                continue
            try:
                checked_at = datetime.fromisoformat(candidate['checked_at'])
            except (KeyError, TypeError, ValueError):
                continue
            if checked_at.tzinfo is not None and checked_at > latest_at:
                latest, latest_at = candidate, checked_at
    return latest


@router.get('/auction-lots', dependencies=[Depends(_browser)])
def auction_lots(month: str | None = Query(default=None, pattern=r'^\d{4}-(0[1-9]|1[0-2])$')):
    if month and not 1 <= int(month[:4]) <= 9998:
        raise HTTPException(422, 'Choose a valid auction month.')
    with SessionLocal() as session:
        row = session.get(DeskflowRelay, 1)
        published = _latest_ireps_schedule(row.overview or {}) if row else None
        result = list_lots(session, published, month, datetime.now(timezone.utc))
        reconciliation = (row.overview or {}).get('schedule_reconciliation') if row else None
        return {**result, 'schedule_reconciliation': reconciliation}


@router.get('/schedule-pdf', dependencies=[Depends(_browser)])
def schedule_pdf_status(request_id: str | None = Query(default=None, pattern=r'^[a-f0-9-]{36}$')):
    with SessionLocal() as session:
        row = session.get(DeskflowRelay, 1)
        overview = (row.overview or {}) if row else {}
        if request_id is None:
            result = _latest_ireps_schedule(overview)
            return {**(result or {'phase': 'unavailable'}), 'desktop_connected': _desktop_connected(row)}
        result = overview.get('schedule_pdf_requests', {}).get(request_id)
        if result:
            return {**result, 'desktop_connected': _desktop_connected(row)}
        if row and row.command_id == request_id:
            return {'phase': 'queued', 'desktop_connected': _desktop_connected(row)}
        raise HTTPException(404, 'This schedule request is no longer available. Start a fresh IREPS check.')


@router.post('/eauction', dependencies=[Depends(_browser)])
def eauction_save(payload: dict = Body(...)):
    return {'data': save_schedule(payload)}


@router.get('/holidays', dependencies=[Depends(_browser)])
def holidays_get():
    return {'data': list_holidays()}


@router.post('/holidays', dependencies=[Depends(_browser)])
def holidays_save(payload: dict = Body(...)):
    return {'data': save_holidays(payload)}


@router.delete('/holidays', dependencies=[Depends(_browser)])
def holidays_delete(day: str):
    return {'data': delete_holiday(day)}


@router.get('/software-update', dependencies=[Depends(_browser)])
def software_update():
    with SessionLocal() as session:
        row = session.get(DeskflowRelay, 1)
        return row.software_update if row and row.software_update else {'phase': 'waiting', 'message': 'Waiting for the Windows desktop companion.'}


@router.get('/workbook-history', dependencies=[Depends(_browser)])
def workbook_history(book: str = '', q: str = Query('', max_length=120), page: int = Query(1, ge=1), limit: int = Query(30, ge=1, le=100), view: str = 'records'):
    if book not in ('', 'parcels', 'catering', 'others') or view not in ('records', 'rows'):
        raise HTTPException(400, 'Invalid workbook history filter.')
    with SessionLocal() as session:
        row = session.get(DeskflowWorkbookArchive, 1)
        if row is None:
            return {'available': False, 'books': [], 'items': [], 'total': 0, 'page': page, 'limit': limit}
        try:
            archive = decrypt_archive(row.ciphertext)
        except RuntimeError as exc:
            raise HTTPException(503, str(exc)) from exc
    needle = q.strip().lower()
    books = [{'id': item['id'], 'portfolio': item['portfolio'], 'file': item['file'], 'rows': item['rowCount'], 'cells': item['cellCount']} for item in archive['workbooks']]
    if view == 'records':
        candidates = (item for item in archive['auctionRecords'] if not book or item['bookId'] == book)
        items = [item for item in candidates if not needle or needle in item['search']]
    else:
        items = []
        for workbook in archive['workbooks']:
            if book and workbook['id'] != book:
                continue
            for sheet in workbook['sheets']:
                for source_row in sheet['rows']:
                    if not needle or needle in source_row['s']:
                        items.append({'bookId': workbook['id'], 'file': workbook['file'], 'sheet': sheet['name'], 'row': source_row})
    offset = (page - 1) * limit
    return {
        'available': True, 'books': books, 'items': items[offset:offset + limit],
        'total': len(items), 'page': page, 'limit': limit, 'view': view,
        'generatedAt': archive['generatedAt'], 'sourceManifest': archive['sourceManifest'],
    }


def _desktop_connected(row):
    return bool(row and row.last_seen_at and (
        datetime.now(timezone.utc) - row.last_seen_at.replace(tzinfo=row.last_seen_at.tzinfo or timezone.utc)
    ).total_seconds() < 30)


@router.post('/{action}', dependencies=[Depends(_browser)])
def command(action: str, payload: dict = Body(...)):
    if action not in ('collect', 'history', 'software-update', 'sync-workbooks', 'schedule-pdf') or payload != {}:
        raise HTTPException(400, 'Invalid Deskflow command.')
    with SessionLocal.begin() as session:
        row = _row(session)
        if not _desktop_connected(row):
            raise HTTPException(503, 'Open the SBCNAV desktop companion on the Windows PC to run this command.')
        if row.command_id:
            raise HTTPException(409, 'A desktop command is already pending.')
        if action == 'schedule-pdf':
            if 'schedule_pdf_requests' not in (row.overview or {}):
                raise HTTPException(409, 'Update the Windows companion from Deskflow to enable IREPS schedule PDFs.')
            if (row.overview.get('progress') or {}).get('busy'):
                raise HTTPException(409, 'The Windows companion is working. Try again when its current task finishes.')
        row.command_id = str(uuid4())
        row.command = {'action': action}
        return {'queued': True, 'request_id': row.command_id} if action == 'schedule-pdf' else {'queued': True}


@router.post('/agent/sync', dependencies=[Depends(administrator)])
def agent_sync(tasks: BackgroundTasks, payload: dict = Body(...)):
    overview = payload.get('overview')
    update = payload.get('software_update')
    if not isinstance(overview, dict) or not isinstance(update, dict):
        raise HTTPException(400, 'Invalid desktop state.')
    with SessionLocal.begin() as session:
        row = _row(session)
        published = _latest_ireps_schedule(row.overview or {}, overview)
        record_lots(session, published, overview, datetime.now(timezone.utc))
        reconciliation = (row.overview or {}).get('schedule_reconciliation') or {}
        row.overview = {**overview, 'published_ireps_schedule': published, 'schedule_reconciliation': reconciliation}
        if published and reconciliation.get('checked_at') != published['checked_at'] and not _schedule_lock.locked():
            retry_at = reconciliation.get('retry_after', 0)
            if reconciliation.get('attempted') != published['checked_at'] or time.time() >= retry_at:
                tasks.add_task(_reconcile_published_schedule, published)
        row.software_update = update
        row.last_seen_at = datetime.now(timezone.utc)
        if payload.get('ack_command_id') == row.command_id and row.command_id:
            row.command_id = None
            row.command = {}
        return {'command_id': row.command_id, **row.command} if row.command_id else {'command_id': None}


def _reconcile_published_schedule(snapshot):
    if not _schedule_lock.acquire(blocking=False):
        return
    try:
        with SessionLocal() as session:
            row = session.get(DeskflowRelay, 1)
            overview = row.overview or {}
            if (overview.get('published_ireps_schedule') or {}).get('checked_at') != snapshot['checked_at']:
                return
            if (overview.get('schedule_reconciliation') or {}).get('checked_at') == snapshot['checked_at']:
                return
        try:
            result = {'checked_at': snapshot['checked_at'], **reconcile_schedule(snapshot, datetime.now(timezone.utc))}
        except Exception:
            _logger.exception('Automatic auction schedule reconciliation failed')
            result = {'attempted': snapshot['checked_at'], 'retry_after': time.time() + 120,
                      'error': 'The schedule workbook could not reconcile. The updater will retry.'}
        with SessionLocal.begin() as session:
            row = _row(session)
            row.overview = {**row.overview, 'schedule_reconciliation': result}
    finally:
        _schedule_lock.release()


@router.post('/agent/workbook-archive', dependencies=[Depends(administrator)])
async def agent_workbook_archive(request: Request):
    if request.headers.get('content-type', '').split(';')[0] != 'application/zip':
        raise HTTPException(415, 'Upload a workbook ZIP bundle.')
    try:
        declared_size = int(request.headers.get('content-length', '0') or 0)
    except ValueError as exc:
        raise HTTPException(400, 'Invalid workbook bundle length.') from exc
    if declared_size > 8_000_000:
        raise HTTPException(413, 'Workbook bundle exceeds the 8 MB limit.')
    chunks = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > 8_000_000:
            raise HTTPException(413, 'Workbook bundle exceeds the 8 MB limit.')
        chunks.append(chunk)
    bundle = b''.join(chunks)
    if not bundle or len(bundle) > 8_000_000:
        raise HTTPException(413, 'Workbook bundle is empty or too large.')
    # Parsing Excel and encrypting the archive must not block the async worker's
    # heartbeat or the companion relay while an upload is being processed.
    return await run_in_threadpool(_save_workbook_archive, bundle)


def _save_workbook_archive(bundle: bytes):
    with SessionLocal.begin() as session:
        row = session.execute(select(DeskflowWorkbookArchive).where(DeskflowWorkbookArchive.id == 1).with_for_update()).scalar_one_or_none()
        if row is None:
            raise HTTPException(503, 'Import the initial workbook archive first.')
        try:
            archive, changed = update_archive(decrypt_archive(row.ciphertext), bundle)
            if changed:
                row.ciphertext = encrypt_archive(archive)
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(400, str(exc)) from exc
    return {'changed': changed, 'generatedAt': archive['generatedAt'],
            'totalRows': archive['totalRows'], 'auctionRecordCount': archive['auctionRecordCount']}
