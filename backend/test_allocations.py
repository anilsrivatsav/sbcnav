import os
import unittest
from unittest.mock import patch

import sqlalchemy as sa
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

os.environ.setdefault("DATABASE_URL", "sqlite+pysqlite:///:memory:")
from allocations import password_hash, records, router


class AllocationTests(unittest.TestCase):
    password = password_hash("local-test")

    def setUp(self):
        self.enterContext(patch.dict(os.environ, WORK_ALLOCATION_PASSWORD_HASH=self.password))
        engine = sa.create_engine("sqlite://", poolclass=sa.pool.StaticPool,
                                  connect_args={"check_same_thread": False})
        self.addCleanup(engine.dispose)
        records.create(engine)
        self.enterContext(patch("allocations.SessionLocal", sessionmaker(engine)))
        app = FastAPI()
        app.include_router(router)
        self.guest = TestClient(app)
        self.api = TestClient(app, headers={"Authorization": "Bearer local-test"})
        self.path = "/api/work-allocation"
        self.task = dict(task="Inspect", owner="Team A", author="Office")

    def test_register_opens_without_credentials(self):
        with patch.dict(os.environ, WORK_ALLOCATION_PASSWORD_HASH=""):
            response = self.guest.get(self.path)
            self.assertEqual(self.api.post(self.path, json=[self.task]).status_code, 503)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "private, no-store")
        self.assertEqual(response.json(), [])

    def test_updates_without_a_name_preserve_history(self):
        item = dict(task="Inspect", owner="Team A")
        self.assertEqual(self.api.post(self.path, json=[item]).status_code, 201)
        self.assertEqual(self.api.put(self.path + "/1/1", json=dict(item, status="Completed", feedback="Checked")).status_code, 200)
        row = self.api.get(self.path + "/1/2").json()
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
        row = self.api.get(self.path + "/1/2").json()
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
        row = self.api.get(self.path + "/1/2").json()
        self.assertEqual(row["section"], "A")
        self.assertEqual(row["history"][-1]["section"], "A")
        self.assertEqual(self.api.put(self.path + "/1/2", json=dict(item, section="")).status_code, 200)
        self.assertEqual(self.api.get(self.path + "/1/3").json()["section"], "")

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

    def test_protected_actions(self):
        self.assertEqual(self.api.post(self.path + "/authorize").status_code, 200)
        self.assertEqual(self.guest.post(self.path + "/authorize",
                         headers={"Authorization": "Bearer wrong"}).status_code, 401)
        for method, path, body in [
            ("GET", "?deleted=true", None), ("GET", "/1/1", None),
            ("POST", "", [self.task]), ("PUT", "/1/1", self.task),
            ("DELETE", "/1/1", None), ("POST", "/1/1/restore", None),
        ]:
            with self.subTest(method=method, path=path):
                response = self.guest.request(method, self.path + path, json=body)
                self.assertEqual(response.status_code, 401)

    def test_feedback_only(self):
        item = dict(self.task, section="A", due="2026-12-30")
        self.assertEqual(self.api.post(self.path, json=[item]).status_code, 201)
        url = self.path + "/1/"
        for invalid in [{"feedback": " "}, {"feedback": "Hi", "task": "Changed"}]:
            self.assertEqual(self.guest.post(url + "1/feedback", json=invalid).status_code, 422)
        note = dict(feedback="Checked")
        self.assertEqual(self.guest.post(url + "1/feedback", json=note).status_code, 200)
        self.assertEqual(self.guest.post(url + "1/feedback", json=note).status_code, 409)
        public = self.guest.get(self.path).json()[0]
        self.assertEqual(public["due"], item["due"])
        self.assertNotIn("section", public)
        self.assertEqual(len(public["history"]), 1)
        self.assertEqual(set(public["history"][0]), {"at", "author", "feedback"})
        for i, due in enumerate(["2027-01-02", None], start=2):
            change = self.guest.post(url + str(i) + "/feedback", json=dict(note, due=due))
            self.assertEqual(change.status_code, 200)
            self.assertEqual(self.guest.get(self.path).json()[0]["due"], due)
        self.assertEqual(self.api.get(url + "4").json()["section"], "A")
        self.assertEqual(self.api.delete(url + "4").status_code, 200)
        self.assertEqual(self.guest.post(url + "5/feedback", json=note).status_code, 409)
