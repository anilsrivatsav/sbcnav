from copy import deepcopy
from datetime import date
from pathlib import Path
import sys
from unittest import TestCase
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent / 'engine'))
from mcdo_close import finish_month


class MonthlyCloseTests(TestCase):
    def setUp(self):
        self.current = {
            'status': 'Data Pending', 'revision': 1, 'fingerprint': 'december',
            'versions': [], 'issues': [], 'pending': ['Earnings and target missing'],
            'configuration': {'annual_target_crore': None, 'target_source': '',
                              'earnings_complete': False, 'earnings_checked_through': None,
                              'assets_verified': True},
        }
        self.previous = {'status': 'Ready to Download', 'configuration': {
            'annual_target_crore': '28.9', 'target_source': 'Annual target order',
            'earnings_complete': True, 'earnings_checked_through': '2026-12-01',
        }}
        self.run = {'run_id': 'verified', 'result': {'earnings_verified': True, 'master_verified': True,
                                                    'database': {'earnings_rows': 1236}}}
        self.published = False

    def request(self, path, payload=None):
        if path == '/monthly/2026-11':
            return deepcopy(self.previous)
        if path == '/monthly/2026-12/draft':
            self.assertEqual(payload['expected_revision'], 1)
            self.current['configuration'] = payload['configuration']
            if payload['configuration']['earnings_complete']:
                self.current['pending'] = []
        if path == '/monthly/2026-12/complete':
            self.assertEqual(payload, {'fingerprint': 'december'})
            self.published = True
            return {'id': 'published-version'}
        return deepcopy(self.current)

    def test_new_month_publishes_from_continuous_verified_coverage(self):
        coverage = {'verified_through': '2026-12-29'}
        with patch('mcdo_close.save_workbook', return_value=True) as save:
            result = finish_month(self.request, self.run, coverage, lambda _: None,
                {'start': '29/12/2026', 'end': '01/01/2027'}, date(2027, 1, 1))
        self.assertTrue(self.published)
        self.assertEqual(coverage['verified_through'], '2027-01-01')
        self.assertEqual(self.current['configuration']['annual_target_crore'], '28.9')
        self.assertEqual(result, {'ready': True, 'period': '2026-12', 'saved_locally': True})
        save.assert_called_once_with('2026-12', {'id': 'published-version'})

    def test_missing_coverage_does_not_publish(self):
        result = finish_month(self.request, self.run, {}, lambda _: None,
            {'start': '29/12/2026', 'end': '01/01/2027'}, date(2027, 1, 1))
        self.assertFalse(self.published)
        self.assertEqual(result, {'ready': False, 'period': '2026-12'})
