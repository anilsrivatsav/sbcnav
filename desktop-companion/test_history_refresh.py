import unittest
from rp.history_refresh import refresh_start, retry_connection, retry_read


def covered():
    return {'complete':True,'reader_version':2,'from_date':'2023-01-01','to_date':'2026-10-27',
            'lot_codes':['A','B'],'coverage':{'complete':True,'expected':2,'visited':['C1','C2']}}


class RefreshTests(unittest.TestCase):
    def test_lost_connection_retries_are_bounded_and_respect_cancellation(self):
        message='page.evaluate: Target page, context or browser has been closed'
        self.assertTrue(retry_connection(message,0,False))
        self.assertFalse(retry_connection(message,3,False))
        self.assertFalse(retry_connection(message,0,True))
        self.assertFalse(retry_connection('Incomplete catalogue scan',0,False))

    def plan(self,previous,codes=('A',)):
        return refresh_start(previous,codes,'2023-01-01','2026-10-27')

    def test_only_read_stages_retry_transient_navigation_errors(self):
        error='Page.goto: Timeout 18000ms exceeded.'
        for action in ('collect','history','contracts','workbook-history','schedule-pdf'):
            self.assertTrue(retry_read(action,error,0,False))
            self.assertFalse(retry_read(action,error,3,False))
            self.assertFalse(retry_read(action,error,0,True))
            self.assertFalse(retry_read(action,'IREPS session expired.',0,False))
        for action in ('save','excel-save','submit','unknown'):
            self.assertFalse(retry_read(action,error,0,False))

    def test_catalogue_count_change_gets_bounded_rescan_without_waiving_coverage(self):
        message='Incomplete catalogue scan: checked 1183 of 1182. Saved evidence is retained.'
        self.assertTrue(retry_connection(message,0,False))
        self.assertFalse(retry_connection(message,3,False))
        self.assertFalse(retry_connection(message,0,True))
        self.assertFalse(retry_connection('Bid viewer belongs to another lot.',0,False))
        self.assertFalse(retry_connection('IREPS session expired. Sign in again.',0,False))
        self.assertTrue(retry_connection('IREPS signed-in controls did not load.',0,False))
        self.assertFalse(retry_connection('IREPS signed-in controls did not load.',3,False))
        for message in ['IREPS page did not finish loading.', 'Locator.click: Timeout 30000ms exceeded.']:
            self.assertTrue(retry_connection(message,0,False))
            self.assertFalse(retry_connection(message,3,False))
            self.assertFalse(retry_connection(message,0,True))

    def test_verified_same_lots_recheck_thirty_days(self):
        self.assertEqual(self.plan(covered()),'2026-09-27')

    def test_new_lot_requires_full_history(self):
        self.assertIsNone(self.plan(covered(),['A','C']))

    def test_old_or_incomplete_scans_cannot_be_reused(self):
        for change in ({'reader_version':1},{'complete':False},{'lot_codes':[]},
                       {'from_date':'2026-10-01'},{'to_date':'2026-10-28'},
                       {'coverage':{'complete':True,'expected':3,'visited':['C1','C2']}},
                       {'coverage':{'complete':True,'expected':2,'visited':['C1','C1']}}):
            with self.subTest(change=change):
                self.assertIsNone(self.plan({**covered(),**change}))

    def test_incremental_refresh_retains_original_full_scan_proof(self):
        previous=covered();previous['baseline_coverage']=previous['coverage']
        previous['coverage']={'complete':True,'expected':1,'visited':['C3']}
        self.assertEqual(self.plan(previous),'2026-09-27')

    def test_failed_incremental_count_cannot_hide_behind_valid_baseline(self):
        previous=covered();previous['baseline_coverage']=previous['coverage']
        previous['coverage']={'complete':True,'expected':2,'visited':['C3']}
        self.assertIsNone(self.plan(previous))

if __name__=='__main__':unittest.main()
