"""Team work register, separate from sanctioned works."""
import os
import secrets
from datetime import date, datetime, timezone
from typing import Annotated, Literal

import sqlalchemy as sa
from fastapi import APIRouter, Body, Depends, Header, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field

from database import SessionLocal
from models import WorkAllocation


def authorize(response: Response, authorization: str = Header(default="")):
    response.headers["Cache-Control"] = "private, no-store"
    key = os.getenv("WORK_ALLOCATION_KEY")
    if not key:
        raise HTTPException(503, "Set WORK_ALLOCATION_KEY on the API server to enable this register.")
    if not secrets.compare_digest(authorization.encode(), f"Bearer {key}".encode()):
        raise HTTPException(401, "Check the team access key.")


router = APIRouter(prefix="/api/work-allocation", dependencies=[Depends(authorize)])
records = WorkAllocation.__table__


class Assignment(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    category: str = Field(default="", max_length=150)
    assigned: date | None = None
    serial: str = Field(default="", max_length=20)
    source_row: int | None = Field(default=None, ge=2, le=1048576)
    task: str = Field(min_length=1, max_length=2000)
    owner: str = Field(min_length=1, max_length=150)
    due: date | None = None
    status: Literal["Assigned", "In progress", "Completed"] = "Assigned"
    feedback: str = Field(default="", max_length=4000)
    author: str = Field(min_length=1, max_length=150)


def serialize(item, history):
    data = item.model_dump(mode="json", exclude={"feedback", "author"})
    event = dict(**data, author=item.author, feedback=item.feedback,
                 at=datetime.now(timezone.utc).isoformat())
    return dict(**data, history=[*history, event])


@router.get("")
def register():
    with SessionLocal() as db:
        return [dict(id=row.id, version=row.version, **row.record)
                for row in db.execute(sa.select(records).order_by(records.c.id.desc()))]


@router.post("", status_code=201)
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


@router.put("/{record_id}/{version}")
def revise(record_id: int, version: int, item: Assignment):
    match = sa.and_(records.c.id == record_id, records.c.version == version)
    with SessionLocal.begin() as db:
        old = db.scalar(sa.select(records.c.record).where(match))
        if old and (old.get("source_row") != item.source_row or
                    (item.source_row and old["assigned"] != str(item.assigned))):
            raise HTTPException(422, "Workbook origin cannot be changed.")
        if old is None or db.execute(records.update().where(match).values(
            record=serialize(item, old["history"]), version=version + 1
        )).rowcount != 1:
            raise HTTPException(409, "This task changed. Refresh and reopen it before saving.")
    return {"version": version + 1}
