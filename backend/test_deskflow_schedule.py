import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import deskflow_router
from fastapi import BackgroundTasks
from mcdo.schedule_reconcile import reconciliation_plan


class PublishedScheduleTests(unittest.TestCase):
    def test_heartbeat_retains_the_latest_verified_schedule(self):
        previous = {
            'phase': 'ready',
            'checked_at': '2026-11-25T16:39:00+05:30',
            'lots': [{'lot': 'SBC-LOT-1'}],
        }
        row = SimpleNamespace(overview={'schedule_pdf_requests': {'previous': previous}},
                              last_seen_at=None, command_id=None)
        database = MagicMock()
        database.return_value.__enter__.return_value.get.return_value = row

        with patch.object(deskflow_router, 'SessionLocal', database), patch.object(deskflow_router, '_row', return_value=row):
            tasks = BackgroundTasks()
            deskflow_router.agent_sync(tasks, {'overview': {'schedule_pdf_requests': {}}, 'software_update': {}})
            self.assertEqual(len(tasks.tasks), 1)
            self.assertEqual(deskflow_router.schedule_pdf_status(None)['lots'], previous['lots'])

            newer_empty = {'phase': 'ready', 'checked_at': '2026-11-25T11:10:00+00:00', 'lots': []}
            deskflow_router.agent_sync(BackgroundTasks(), {
                'overview': {'schedule_pdf_requests': {'newer': newer_empty, 'previous': previous,
                                                        'failed': {'phase': 'error'}}},
                'software_update': {},
            })
            self.assertEqual(deskflow_router.schedule_pdf_status(None)['checked_at'], newer_empty['checked_at'])
            self.assertEqual(deskflow_router.schedule_pdf_status(None)['lots'], [])
            self.assertEqual(deskflow_router.schedule_pdf_status('previous')['lots'], previous['lots'])

    def test_reconciles_reschedule_and_prefers_the_matching_current_row(self):
        lots = [{'catalogue': 'SBC-PRL-100', 'start': '2026-12-04T11:00:00+05:30'},
                {'catalogue': 'SBC-PRK-101', 'start': '2026-12-05T13:30:00+05:30'}]
        original = {'catalogueId': 'SBC-PRL-100', 'date': '2026-12-04', 'time': '11:00',
                    'status': 'scheduled', 'category': 'Parcel', 'sheetTab': 'October 26',
                    'sheetRow': 9, 'syncId': ''}
        current = {**original, 'sheetTab': 'November 26', 'sheetRow': 4}
        parking = {**original, 'catalogueId': 'SBC-PRK-101', 'date': '2026-12-03', 'category': 'Parking'}
        now = datetime(2026, 12, 1, tzinfo=timezone.utc)
        plan, attention = reconciliation_plan(lots, [original, current, parking], now)
        self.assertEqual(plan, [(current, [original], '2026-12-04', '11:00', False),
                                (parking, [], '2026-12-05', '13:30', True)])
        self.assertEqual(attention, [])
        final = [{**current, 'sheetTab': 'December 26'},
                 {**parking, 'date': '2026-12-05', 'time': '13:30', 'sheetTab': 'December 26'}]
        self.assertEqual(reconciliation_plan(lots, final, now), ([], []))
        self.assertEqual(reconciliation_plan(lots, [original, {**parking, 'status': 'cancelled'}], now)[1],
                         ['SBC-PRK-101'])
