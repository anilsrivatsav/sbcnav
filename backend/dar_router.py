"""DAR routes require the parent DeskFlow session plus a short-lived second grant."""
import base64
import hashlib
import hmac
import json
import os
import secrets
import threading
import time
from datetime import date, datetime, timezone

from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, Body, Header, HTTPException, Response
from sqlalchemy import delete, update
from sqlalchemy.exc import IntegrityError

from database import SessionLocal
from models import DarRegister, DarSession

router = APIRouter()
_attempts = []
_guard = threading.Lock()


def _config():
    try:
        salt, verifier = os.environ["DAR_VERIFIER"].split(":")
        return bytes.fromhex(salt), bytes.fromhex(verifier), Fernet(os.environ["DAR_DATA_KEY"].encode())
    except (KeyError, ValueError, TypeError):
        raise HTTPException(503, "DAR access is not configured.") from None


def _digest(authorization, grant):
    _, verifier, _ = _config()
    return hmac.digest(verifier, (authorization + ":" + grant).encode(), "sha256").hex()


@router.post("/dar-unlock")
def unlock(response: Response, payload: dict = Body(...), authorization: str = Header()):
    response.headers["Cache-Control"] = "no-store"
    salt, verifier, _ = _config()
    password = payload.get("password")
    if not isinstance(password, str) or not 1 <= len(password) <= 256:
        raise HTTPException(400, "Enter the DAR password.")
    with _guard:
        now = time.monotonic()
        _attempts[:] = [t for t in _attempts if now - t < 60]
        if len(_attempts) >= 5:
            raise HTTPException(429, "Too many attempts. Try again in a minute.")
        _attempts.append(now)
        supplied = hashlib.scrypt(password.encode(), salt=salt, n=2**15, r=8, p=3, maxmem=67108864)
        if not hmac.compare_digest(supplied, verifier):
            raise HTTPException(403, "Incorrect DAR password.")
        _attempts.pop()
    # Parent router has verified the signature and expiration.
    encoded = authorization.split(".")[1]
    parent_expiry = json.loads(base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)))["exp"]
    expires = min(int(time.time()) + 900, parent_expiry)
    grant = secrets.token_urlsafe(32)
    with SessionLocal.begin() as db:
        db.execute(delete(DarSession).where(DarSession.expires <= int(time.time())))
        db.add(DarSession(digest=_digest(authorization, grant), expires=expires))
    return {"grant": grant, "expires": expires}


@router.post("/dar-lock")
def lock(authorization: str = Header(), x_dar_token: str = Header("")):
    with SessionLocal.begin() as db:
        db.execute(delete(DarSession).where(DarSession.digest == _digest(authorization, x_dar_token)))
    return {"locked": True}


def _load(db, authorization, grant):
    access = db.get(DarSession, _digest(authorization, grant))
    if not access or access.expires <= time.time():
        raise HTTPException(403, "Unlock DAR again.")
    record = db.get(DarRegister, 1)
    if not record:
        return {"version": 0, "cases": []}
    try:
        cases = json.loads(_config()[2].decrypt(record.ciphertext.encode()))
    except InvalidToken:
        raise HTTPException(503, "Cannot read DAR register. Check the DAR data key.") from None
    return {"version": record.version, "cases": cases}


@router.get("/dar-cases")
def register(response: Response, authorization: str = Header(), x_dar_token: str = Header("")):
    response.headers["Cache-Control"] = "no-store"
    with SessionLocal() as db:
        return _load(db, authorization, x_dar_token)


def _case(item, previous=None):
    fields = item.get("fields") if isinstance(item, dict) else None
    if not isinstance(fields, list) or len(fields) != 23 or any(
            not isinstance(v, str) or len(v) > 8000 for v in fields):
        raise HTTPException(400, "Invalid case fields.")
    fields = [v.strip() for v in fields]
    if not fields[5] or not fields[6]:
        raise HTTPException(400, "Each case needs a file number and employee name.")
    due = item.get("due", "")
    action = item.get("action", "")
    try:
        if due != "" and date.fromisoformat(due).isoformat() != due:
            raise ValueError
    except (TypeError, ValueError):
        raise HTTPException(400, "Invalid due date.") from None
    if not isinstance(action, str) or len(action) > 2000:
        raise HTTPException(400, "Invalid next action.")
    history = previous["history"] if previous else []
    if not previous or previous["fields"][19] != fields[19]:
        history.append({"at": datetime.now(timezone.utc).isoformat(), "status": fields[19]})
    return {"id": previous["id"] if previous else secrets.token_hex(16),
            "fields": fields, "action": action.strip(), "due": due, "history": history}


def _conflict():
    raise HTTPException(409, "Register changed. Reload DAR before saving.")


@router.post("/dar-cases")
def save(response: Response, payload: dict = Body(...), authorization: str = Header(), x_dar_token: str = Header("")):
    response.headers["Cache-Control"] = "no-store"
    with SessionLocal.begin() as db:
        data = _load(db, authorization, x_dar_token)
        version, cases = data["version"], data["cases"]
        if payload.get("version") != version:
            _conflict()
        batch = payload.get("cases")
        if not isinstance(batch, list) or not 1 <= len(batch) <= 500:
            raise HTTPException(400, "Save between 1 and 500 cases.")
        by_id = {row["id"]: i for i, row in enumerate(cases)}
        for item in batch:
            if isinstance(item, dict) and item.get("id"):
                if len(batch) != 1 or str(item["id"]) not in by_id:
                    raise HTTPException(400, "Unknown case.")
                i = by_id[item["id"]]
                cases[i] = _case(item, cases[i])
            else:
                cases.append(_case(item))
        if len({c["fields"][5].casefold() for c in cases}) != len(cases):
            raise HTTPException(409, "Duplicate file number. No changes saved.")
        ciphertext = _config()[2].encrypt(json.dumps(cases).encode()).decode()
        if version:
            result = db.execute(update(DarRegister).where(DarRegister.id == 1, DarRegister.version == version)
                                .values(version=version + 1, ciphertext=ciphertext))
            if result.rowcount != 1:
                _conflict()
        else:
            db.add(DarRegister(id=1, version=1, ciphertext=ciphertext))
            try:
                db.flush()
            except IntegrityError:
                _conflict()
        return {"version": version + 1, "cases": cases}
