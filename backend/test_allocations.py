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
        app = FastAPI()
        app.include_router(router)
        self.api = TestClient(app)
        self.path = "/api/work-allocation"
        self.task = dict(task="Inspect", owner="Team A", author="Office")

    def test_register_opens_without_credentials(self):
        with patch.dict(os.environ, WORK_ALLOCATION_KEY=""):
            response = self.api.get(self.path)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "private, no-store")
        self.assertEqual(response.json(), [])

    def test_updates_without_a_name_preserve_history(self):
        item = dict(task="Inspect", owner="Team A")
        self.assertEqual(self.api.post(self.path, json=[item]).status_code, 201)
        self.assertEqual(self.api.put(self.path + "/1/1", json=dict(item, status="Completed", feedback="Checked")).status_code, 200)
        row = self.api.get(self.path).json()[0]
        self.assertEqual(len(row["history"]), 2)
        self.assertEqual(row["history"][-1]["author"], "")
        self.assertEqual(row["history"][-1]["feedback"], "Checked")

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

    def test_section_survives_feedback_from_older_clients(self):
        item = dict(self.task, category="Freight", section="A")
        self.assertEqual(self.api.post(self.path, json=[item]).status_code, 201)
        self.assertEqual(self.api.put(self.path + "/1/1", json=self.task).status_code, 200)
        row = self.api.get(self.path).json()[0]
        self.assertEqual(row["section"], "A")
        self.assertEqual(row["history"][-1]["section"], "A")
        self.assertEqual(self.api.put(self.path + "/1/2", json=dict(item, section="")).status_code, 200)
        self.assertEqual(self.api.get(self.path).json()[0]["section"], "")

    def test_trash_preserves_workbook_origin_and_feedback(self):
        item = dict(self.task, assigned="2026-11-20", source_row=8,
                    section="A", feedback="Reviewed", due="2026-12-22")
        self.assertEqual(self.api.post(self.path, json=[item]).status_code, 201)
        original = self.api.get(self.path).json()[0]
        url = self.path + "/1/"
        self.assertEqual(self.api.post(url + "1/restore").status_code, 409)
        self.assertEqual(self.api.delete(url + "1").status_code, 200)
        self.assertEqual(self.api.get(self.path).json(), [])
        deleted = self.api.get(self.path + "?deleted=true").json()
        self.assertEqual(len(deleted), 1)
        self.assertTrue(deleted[0]["deleted_at"])
        self.assertEqual(self.api.delete(url + "1").status_code, 409)
        self.assertEqual(self.api.delete(url + "2").status_code, 409)
        self.assertEqual(self.api.put(url + "2", json=item).status_code, 409)
        self.assertEqual(self.api.post(self.path, json=[item]).status_code, 409)
        self.assertEqual(self.api.post(url + "1/restore").status_code, 409)
        self.assertEqual(self.api.post(url + "2/restore").status_code, 200)
        self.assertEqual(self.api.get(self.path).json(), [dict(original, version=3)])
        self.assertEqual(self.api.get(self.path + "?deleted=true").json(), [])
