import os
import unittest
from unittest.mock import patch

import sqlalchemy as sa
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

os.environ.setdefault("DATABASE_URL", "sqlite+pysqlite:///:memory:")
from allocations import records, router


class AllocationTests(unittest.TestCase):
    def setUp(self):
        engine = sa.create_engine("sqlite://", poolclass=sa.pool.StaticPool,
                                  connect_args={"check_same_thread": False})
        self.addCleanup(engine.dispose)
        records.create(engine)
        self.enterContext(patch("allocations.SessionLocal", sessionmaker(engine)))
        self.enterContext(patch.dict(os.environ, WORK_ALLOCATION_KEY="testing"))
        app = FastAPI()
        app.include_router(router)
        self.api = TestClient(app, headers={"Authorization": "Bearer testing"})
        self.path = "/api/work-allocation"
        self.task = dict(task="Inspect", owner="Team A", author="Office")

    def test_protected(self):
        self.assertEqual(self.api.get(self.path, headers={"Authorization": ""}).status_code, 401)
        with patch.dict(os.environ, WORK_ALLOCATION_KEY=""):
            self.assertEqual(self.api.get(self.path).status_code, 503)

    def test_atomic_import_and_concurrent_feedback(self):
        bad = [self.task, dict(self.task, owner=" ")]
        self.assertEqual(self.api.post(self.path, json=bad).status_code, 422)
        self.assertEqual(self.api.get(self.path).json(), [])
        self.assertEqual(self.api.post(self.path, json=[self.task]).status_code, 201)
        update = dict(self.task, feedback="Checked", status="Completed")
        url = self.path + "/1/1"
        self.assertEqual(self.api.put(url, json=update).status_code, 200)
        self.assertEqual(self.api.put(url, json=self.task).status_code, 409)
        row = self.api.get(self.path).json()[0]
        self.assertEqual(row["version"], 2)
        self.assertEqual(row["history"][-1]["feedback"], "Checked")

    def test_workbook_identity(self):
        item = dict(self.task, assigned="2026-11-20", category="Freight", serial="7")
        rows = [dict(item, source_row=i) for i in (10, 13)]
        self.assertEqual(self.api.post(self.path, json=rows).status_code, 201)
        self.assertEqual(self.api.post(self.path, json=rows).status_code, 409)
        self.assertEqual(len(self.api.get(self.path).json()), 2)
