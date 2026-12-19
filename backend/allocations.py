"""Team work register, separate from sanctioned works."""
from datetime import date, datetime, timezone
from typing import Annotated, Literal

import sqlalchemy as sa
from fastapi import APIRouter, Body, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field

from database import SessionLocal
from models import WorkAllocation


def prevent_caching(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


router = APIRouter(prefix="/api/work-allocation", dependencies=[Depends(prevent_caching)])
records = WorkAllocation.__table__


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


def serialize(item, history):
    data = item.model_dump(mode="json", exclude={"feedback", "author"})
    event = dict(**data, author=item.author, feedback=item.feedback,
                 at=datetime.now(timezone.utc).isoformat())
    return dict(**data, history=[*history, event])


@router.get("")
def register(deleted: bool = False):
    with SessionLocal() as db:
        return [dict(id=row.id, version=row.version, **row.record)
                for row in db.execute(sa.select(records).order_by(records.c.id.desc()))
                if bool(row.record.get("deleted_at")) == deleted]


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


def change_record(record_id, version, *, item=None, restore=False):
    match = sa.and_(records.c.id == record_id, records.c.version == version)
    conflict = HTTPException(409, "This work changed. Refresh the register and reopen it.")
    with SessionLocal.begin() as db:
        old = db.scalar(sa.select(records.c.record).where(match))
        if old is None or bool(old.get("deleted_at")) != restore:
            raise conflict
        if restore:
            updated = {key: value for key, value in old.items() if key != "deleted_at"}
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


@router.put("/{record_id}/{version}")
def revise(record_id: int, version: int, item: Assignment):
    return change_record(record_id, version, item=item)


@router.delete("/{record_id}/{version}")
def remove(record_id: int, version: int):
    return change_record(record_id, version)


@router.post("/{record_id}/{version}/restore")
def restore(record_id: int, version: int):
    return change_record(record_id, version, restore=True)
