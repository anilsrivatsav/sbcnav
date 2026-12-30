import hashlib
import os
import unittest
from unittest.mock import patch

from cryptography.fernet import Fernet
from fastapi import HTTPException, Response
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import dar_router as dar
from deskflow_router import _browser, unlock
from models import DarRegister, DarSession


class DarTests(unittest.TestCase):
    def setUp(self):
        salt = os.urandom(16)
        verifier = hashlib.scrypt(b"test-dar", salt=salt, n=2**15, r=8, p=3, maxmem=67108864)
        env = patch.dict(os.environ, DAR_VERIFIER=salt.hex()+":"+verifier.hex(),
                         DAR_DATA_KEY=Fernet.generate_key().decode(), MCDO_ADMIN_TOKEN=os.urandom(32).hex(),
                         DESKFLOW_PASSWORD="test-parent")
        env.start()
        self.addCleanup(env.stop)
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        DarRegister.__table__.create(engine)
        DarSession.__table__.create(engine)
        db = patch.object(dar, "SessionLocal", sessionmaker(engine))
        db.start()
        self.addCleanup(db.stop)
        self.auth = "Bearer " + unlock({"password": "test-parent"})["token"]
        self.response = Response()
        self.grant = dar.unlock(self.response, {"password": "test-dar"}, self.auth)["grant"]

    def test_independent_grant(self):
        _browser(self.auth)
        with self.assertRaises(HTTPException):
            dar.unlock(self.response, {"password": "test-parent"}, self.auth)
        with self.assertRaises(HTTPException):
            dar.register(self.response, self.auth, "")
        other = "Bearer " + unlock({"password": "test-parent"})["token"]
        with self.assertRaises(HTTPException):
            dar.register(self.response, other, self.grant)
        with patch("dar_router.time.time", return_value=10**10), self.assertRaises(HTTPException):
            dar.register(self.response, self.auth, self.grant)
        dar.lock(self.auth, self.grant)
        with self.assertRaises(HTTPException):
            dar.register(self.response, self.auth, self.grant)

    def test_register(self):
        def save(version, row):
            return dar.save(self.response, {"version": version, "cases": [row]}, self.auth, self.grant)

        fields = [""] * 23
        fields[5], fields[6], fields[19] = "01/2026", "Fictional employee", "Under inquiry"
        row = save(0, {"fields": fields})["cases"][0]
        with self.assertRaises(HTTPException):
            save(0, row)
        with self.assertRaises(HTTPException):
            save(1, {"fields": fields})
        row["fields"][19] = "Closed"
        row["history"] = []
        save(1, row)
        data = dar.register(self.response, self.auth, self.grant)
        self.assertEqual([h["status"] for h in data["cases"][0]["history"]], ["Under inquiry", "Closed"])
        with dar.SessionLocal() as db:
            self.assertNotIn("Fictional employee", db.get(DarRegister, 1).ciphertext)
