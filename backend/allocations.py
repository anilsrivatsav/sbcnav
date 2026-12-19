"""Team work register, separate from sanctioned works."""
import hashlib
import os
import secrets
import threading
import time
from collections import deque
from datetime import date, datetime, timezone
from typing import Annotated, Literal

import sqlalchemy as sa
from fastapi import APIRouter, Body, Depends, Header, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from database import SessionLocal
from models import WorkAllocation


def prevent_caching(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


router = APIRouter(prefix="/api/work-allocation", dependencies=[Depends(prevent_caching)])
records = WorkAllocation.__table__

_attempts = deque(maxlen=1024)
_attempt_lock = threading.Lock()


def password_hash(password: str, salt: bytes | None = None):
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 600_000)
    return f"{salt.hex()}:{digest.hex()}"


def require_password(request: Request, authorization: str = Header(default="")):
    configured = os.getenv("WORK_ALLOCATION_PASSWORD_HASH", "")
    try:
        salt, digest = map(bytes.fromhex, configured.split(":"))
        if len(salt) != 16 or len(digest) != 32:
            raise ValueError
    except ValueError:
        raise HTTPException(503, "Work allocation password is not configured.") from None
    scheme, _, password = authorization.partition(" ")
    if scheme != "Bearer" or not password.strip() or len(password) > 256:
        raise HTTPException(401, "Enter the work allocation password.")
    client = request.headers.get("x-real-ip") or request.client.host
    now = time.monotonic()
    with _attempt_lock:
        while _attempts and _attempts[0][0] <= now - 60:
            _attempts.popleft()
        if sum(ip == client for _, ip in _attempts) >= 12:
            raise HTTPException(429, "Too many attempts. Try again in a minute.")
        _attempts.append((now, client))
    if not secrets.compare_digest(password_hash(password, salt), configured):
        raise HTTPException(401, "Incorrect password.")
    with _attempt_lock:
        if (now, client) in _attempts:
            _attempts.remove((now, client))


protected = [Depends(require_password)]


@router.post("/authorize", dependencies=protected)
def authorize():
    return {"authorized": True}


class Feedback(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    feedback: str = Field(min_length=1, max_length=4000)
    due: date | None = None


class Assignment(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    category: str = Field(default="", max_length=150)
    section: str = Field(default="", max_length=150)
    assigned: date | None = None
    serial: str = Field(default="", max_length=20)
    source_row: int | None = Field(default=None, ge=2, le=1048576)
    task: str = Field(min_length=1, max_length=2000)
    owner: str = Field(min_length=1, max_length=150)
    due: date | None = None
    status: Literal["Assigned", "In progress", "Completed"] = "Assigned"
    feedback: str = Field(default="", max_length=4000)
    author: str = Field(default="", max_length=150)


def with_event(data, history, feedback, author=""):
    event = dict(**data, author=author, feedback=feedback,
                 at=datetime.now(timezone.utc).isoformat())
    return dict(**data, history=[*history, event])


def serialize(item, history):
    data = item.model_dump(mode="json", exclude={"feedback", "author"})
    return with_event(data, history, item.feedback, item.author)


def public_row(row):
    # The register needs the display fields and dated notes, not prior work snapshots.
    fields = ("category", "assigned", "serial", "source_row", "task", "owner", "due", "status")
    notes = [{k: event.get(k, "") for k in ("at", "author", "feedback")}
             for event in row.record["history"] if event.get("feedback")]
    return dict(id=row.id, version=row.version, history=notes,
                **{k: row.record.get(k) for k in fields})


@router.get("")
def register(request: Request, deleted: bool = False, authorization: str = Header(default="")):
    if deleted:
        require_password(request, authorization)
    with SessionLocal() as db:
        return [dict(id=row.id, version=row.version, **row.record) if deleted else public_row(row)
                for row in db.execute(sa.select(records).order_by(records.c.id.desc()))
                if bool(row.record.get("deleted_at")) == deleted]


@router.get("/{record_id}/{version}", dependencies=protected)
def details(record_id: int, version: int):
    with SessionLocal() as db:
        record = db.scalar(sa.select(records.c.record).where(
            records.c.id == record_id, records.c.version == version))
        if record is None:
            raise HTTPException(409, "This work changed. Refresh the register and reopen it.")
        return dict(id=record_id, version=version, **record)


@router.post("", status_code=201, dependencies=protected)
def create(items: Annotated[list[Assignment], Body(min_length=1, max_length=1000)]):
    values = []
    for item in items:
        if item.source_row and not item.assigned:
            raise HTTPException(422, "Imported rows require an assignment date.")
        source = f"{item.assigned}:{item.source_row}" if item.source_row else None
        values.append(dict(source=source, version=1, record=serialize(item, [])))
    try:
        with SessionLocal.begin() as db:
            db.execute(records.insert(), values)
    except sa.exc.IntegrityError as exc:
        raise HTTPException(409, "A row from this register already exists. Nothing imported.") from exc
    return {"created": len(items)}


def change_record(record_id, version, *, item=None, restore=False, note=None):
    match = sa.and_(records.c.id == record_id, records.c.version == version)
    conflict = HTTPException(409, "This work changed. Refresh the register and reopen it.")
    with SessionLocal.begin() as db:
        old = db.scalar(sa.select(records.c.record).where(match))
        if old is None or bool(old.get("deleted_at")) != restore:
            raise conflict
        if restore:
            updated = {key: value for key, value in old.items() if key != "deleted_at"}
        elif note is not None:
            data = old.copy()
            history = data.pop("history")
            if "due" in note.model_fields_set:
                data["due"] = note.due.isoformat() if note.due else None
            updated = with_event(data, history, note.feedback)
        elif item is None:
            # Keep workbook identity and feedback intact while in Trash.
            updated = dict(old, deleted_at=datetime.now(timezone.utc).isoformat())
        else:
            if old.get("source_row") != item.source_row or (
                item.source_row and old["assigned"] != str(item.assigned)
            ):
                raise HTTPException(422, "Workbook origin cannot be changed.")
            if "section" not in item.model_fields_set:
                item.section = old.get("section", "")
            updated = serialize(item, old["history"])
        if db.execute(records.update().where(match).values(
            record=updated, version=version + 1
        )).rowcount != 1:
            raise conflict
    return {"version": version + 1}


@router.post("/{record_id}/{version}/feedback")
def add_feedback(record_id: int, version: int, note: Feedback):
    return change_record(record_id, version, note=note)


@router.put("/{record_id}/{version}", dependencies=protected)
def revise(record_id: int, version: int, item: Assignment):
    return change_record(record_id, version, item=item)


@router.delete("/{record_id}/{version}", dependencies=protected)
def remove(record_id: int, version: int):
    return change_record(record_id, version)


@router.post("/{record_id}/{version}/restore", dependencies=protected)
def restore(record_id: int, version: int):
    return change_record(record_id, version, restore=True)
