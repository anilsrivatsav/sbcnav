import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
import server


class ControllerTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.state = patch.object(server, 'STATE', Path(self.folder.name))
        self.state.start()
        (server.STATE / 'operator.key').write_text('test-placeholder-not-a-real-key')
        self.controller = server.Controller()

    def tearDown(self):
        self.state.stop()
        self.folder.cleanup()

    def test_scan_estimate_uses_newly_checked_items_after_resume(self):
        with patch.object(server.time, 'monotonic', side_effect=[100, 104, 112, 113]):
            self.controller.report_scan_progress('Contract lookups', 70, 100)
            self.controller.report_scan_progress('Contract lookups', 71, 100)
            self.assertIsNone(self.controller.snapshot()['scan_progress']['eta_seconds'])
            self.controller.report_scan_progress('Contract lookups', 72, 100)
            self.assertEqual(self.controller.snapshot()['scan_progress']['eta_seconds'], 168)
            self.controller.report_scan_progress('Payment searches', 0, 8)
            progress = self.controller.snapshot()['scan_progress']
            self.assertEqual((progress['done'], progress['total']), (0, 8))
            self.assertIsNone(progress['eta_seconds'])

    def test_restart_retains_run_without_claiming_completion(self):
        self.controller.save(phase='collecting', run={'run_id': 'saved', 'state': 'awaiting_ireps'})
        restored = server.Controller().snapshot()
        self.assertEqual(restored['phase'], 'interrupted')
        self.assertEqual(restored['run']['run_id'], 'saved')
        self.assertFalse(restored['busy'])
        self.assertNotIn('test-placeholder', json.dumps(restored))

    def test_duplicate_start_rejected(self):
        self.controller.thread = unittest.mock.Mock()
        self.controller.thread.is_alive.return_value = True
        with self.assertRaisesRegex(RuntimeError, 'already running'):
            self.controller.command('start')

    def test_mers_opens_browser_first_and_keeps_regular_state_on_failure(self):
        mers = self.controller.mers
        mers.request = Mock()
        mers.browser = Mock()
        self.controller.save(phase='complete', run={'run_id': 'ireps', 'state': 'complete'})
        with patch('mcdo_mers.collect', side_effect=ValueError('MERS sign-in timed out.')):
            mers.work()
        self.assertTrue(mers.browser.call_args.args[1]['mers_only'])
        mers.request.assert_not_called()
        status = self.controller.snapshot()
        self.assertEqual(status['phase'], 'complete')
        self.assertEqual(status['run']['run_id'], 'ireps')
        self.assertEqual(status['mers']['phase'], 'error')

    def test_regular_update_can_start_while_mers_waits_for_sign_in(self):
        self.controller.mers.thread = Mock()
        self.controller.mers.thread.is_alive.return_value = True
        self.controller.mers.save(phase='login')
        with patch.object(server.threading, 'Thread') as thread:
            self.controller.command('start')
        self.assertEqual(thread.call_args.kwargs['args'], ('start',))
        self.assertEqual(self.controller.snapshot()['mers']['phase'], 'login')

    def test_evidence_reader_forwards_dense_search_limit(self):
        reader = server.EvidenceReader.__new__(server.EvidenceReader)
        with patch.object(server.Ireps, 'all_rows', return_value=[]) as fetch:
            self.assertEqual(reader.all_rows('contracts', max_rows=50), [])
        fetch.assert_called_once_with('contracts', filtered=False, max_rows=50)

    def test_resume_after_lost_apply_response_reads_server_first(self):
        self.controller.save(run={'run_id': 'saved'})
        complete = {'run_id': 'saved', 'state': 'complete'}
        with patch.object(server, 'request', side_effect=[{}, complete]) as api:
            self.controller.work('resume')
        self.assertEqual(self.controller.snapshot()['phase'], 'complete')
        self.assertEqual(api.call_count, 2)

    def test_resume_pending_preview_applies_once(self):
        self.controller.save(run={'run_id': 'saved'})
        with patch.object(server, 'request', side_effect=[{}, {'run_id': 'saved', 'state': 'preview_ready'}, {}, {'run_id': 'saved', 'state': 'complete'}]) as api:
            self.controller.work('resume')
        self.assertEqual(self.controller.snapshot()['phase'], 'complete')
        self.assertEqual([call.args[0] for call in api.call_args_list].count('/runs/saved/apply'), 1)

    def test_resume_incomplete_scan_reconnects_and_submits_only_fresh_evidence(self):
        self.controller.save(run={'run_id': 'saved'})
        new = {'run_id':'fresh','state':'awaiting_ireps','connector':{'start':'23/11/2026','end':'25/11/2026'}}
        receipt_evidence = {'run_id':'fresh','completed_categories':['Advertising']}
        responses = [{}, {'run_id':'saved','state':'awaiting_ireps'}, [], new,
                     {'run_id':'fresh','state':'preview_ready'}, {}, {'run_id':'fresh','state':'complete'}]
        with patch.object(server, 'request', side_effect=responses) as api, \
                patch.object(self.controller, 'collect_ireps_evidence',
                             side_effect=[server.BrowserTimeout('Navigation stalled'), receipt_evidence]) as reader:
            self.controller.work('resume')
        self.assertEqual(self.controller.snapshot()['phase'], 'complete')
        self.assertEqual(reader.call_count, 2)
        self.assertIn(unittest.mock.call('/runs/fresh/evidence', receipt_evidence), api.call_args_list)
        self.assertNotIn('/runs/saved/evidence', [call.args[0] for call in api.call_args_list])

    def test_inventory_reuses_only_verified_same_day_receipts_already_in_earnings(self):
        completed = {'run_id':'prior','state':'complete','result':{'earnings_verified':True}}
        evidence = {'start':'19/11/2026','end':'24/11/2026',
                    'completed_categories':['Advertising'],'pdfs':{'ES26TEST':'verified PDF'}}
        server.write_state(server.STATE / 'prior.json', evidence)
        config = {'start':'23/11/2026','end':'24/11/2026','categories':['Advertising'],
                  'existing_invoices':['ES26TEST']}
        self.assertEqual(self.controller.recent_receipt_evidence([completed],config), evidence)
        self.assertIsNone(self.controller.recent_receipt_evidence([completed],{**config,'existing_invoices':[]}))
        self.assertIsNone(self.controller.recent_receipt_evidence([completed],{**config,'end':'25/11/2026'}))

    def test_receipt_retry_preserves_completed_read_stages(self):
        cfg = {'start':'23/11/2026','end':'25/11/2026','categories':['Advertising'],
               'existing_invoices':[],'known_due':{}}
        reader = unittest.mock.Mock(observed={},warnings=[],confirmed_paid_due={})
        reader.contracts.return_value = {}
        reader.failures.return_value = []
        reader.payments.side_effect = [server.BrowserTimeout('Payments took too long'), []]
        with self.assertRaises(server.BrowserTimeout):
            self.controller.collect_receipts(reader,'original',cfg,None)
        prior = {'run_id':'original','state':'awaiting_ireps'}
        verified = self.controller.collect_receipts(reader,'retry',cfg,prior)
        self.assertEqual(verified['run_id'],'retry')
        self.assertEqual(verified['completed_categories'],['Advertising'])
        reader.contracts.assert_called_once()
        reader.failures.assert_called_once()

    def test_routine_collector_uses_recent_awards_and_exact_watch_queries(self):
        cfg = {'start':'23/11/2026','end':'26/11/2026','categories':['Advertising'],
               'existing_invoices':[], 'known_due':{}, 'master_contracts':['ACTIVE'],
               'scan_mode':'incremental', 'contracts_since':'16/11/2026',
               'master_watch':[{'contract':'ACTIVE','status':'Running','pending':False,'dues':[]}]}
        reader = unittest.mock.Mock(observed={}, warnings=[], confirmed_paid_due={})
        reader.contracts.return_value = {}
        reader.contract_record.return_value = {'contract':'ACTIVE','category':'Advertising','status':'LIVE'}
        reader.failures.return_value = []
        reader.payments.return_value = []
        result = self.controller.collect_receipts(reader,'routine',cfg,None)
        reader.contracts.assert_called_once_with(['Advertising'],'16/11/2026','26/11/2026')
        reader.contract_record.assert_called_once_with('ACTIVE','26/11/2026')
        self.assertEqual(reader.payments.call_args.kwargs['queries'],[])
        reader.terms.assert_not_called()
        self.assertNotIn('contract_reconciliation',result)
        self.assertIn('contract_updates',result)

    def test_inventory_resumes_at_unchecked_category(self):
        from contract_collector import collect_inventory
        asof = '24/11/2026'
        record = {'contract':'SBC-EXAMPLE','contract_date':'01/11/2026'}
        previous = {'asof':asof,'contracts':[record],'details':{'SBC-EXAMPLE':{}},
                    'payments':[],'errors':[],'contract_conflicts':{},'warnings':['Source warning'],
                    'completed_categories':['Advertising'],'completed_payment_categories':['Advertising']}
        reader = unittest.mock.Mock(warnings=[])
        reader.read_category_rows.return_value = []
        with patch('contract_collector.CATEGORIES',['Advertising','Catering']):
            complete = collect_inventory(reader,self.controller,asof,unittest.mock.Mock(),previous=previous)
        self.assertEqual(complete['contracts'],[record])
        self.assertEqual(complete['warnings'],['Source warning'])
        self.assertTrue(complete['collection_complete'])
        self.assertEqual([call.args[:2] for call in reader.read_category_rows.call_args_list],
                         [('Contracts','Catering'),('Payments','Catering')])

    def test_full_inventory_failure_keeps_and_applies_completed_receipts(self):
        run = {'run_id': 'today', 'state': 'awaiting_ireps', 'connector': {
            'start': '16/11/2026', 'end': '24/11/2026', 'categories': ['Advertising'],
            'existing_invoices': [], 'known_due': {}, 'full_contract_reconciliation': True,
        }}
        reader = unittest.mock.Mock(observed={'ES26TEST': {'invoice': 'ES26TEST'}}, warnings=[], confirmed_paid_due={})
        reader.contracts.return_value = {}
        reader.payments.return_value = []
        reader.failures.return_value = []
        def interrupted_inventory(*args):
            saved = server.read_state(server.STATE / 'today.json')
            self.assertEqual(saved['completed_categories'], ['Advertising'])
            self.assertEqual(saved['payments'], [{'invoice': 'ES26TEST'}])
            self.assertNotIn('contract_reconciliation', saved)
            raise server.IncompleteResultsError('IREPS repeated page 6.')
        def request(path, payload=None):
            if path == '/runs':
                return run if payload is not None else []
            if path == '/runs/today/evidence':
                self.assertNotIn('contract_reconciliation', payload)
                self.assertEqual(payload['payments'], [{'invoice': 'ES26TEST'}])
                self.assertTrue(payload['warnings'][0].startswith('Full contract inventory deferred:'))
                return {'run_id': 'today', 'state': 'preview_ready'}
            if path == '/runs/today':
                return {'run_id': 'today', 'state': 'complete',
                        'warnings': ['Full contract inventory deferred: IREPS repeated a page.']}
            self.assertIn(path, ('/session', '/runs/today/apply'))
            return {}
        with patch.object(server, 'request', side_effect=request) as api, \
                patch.object(server, 'sync_playwright'), patch.object(server.app, 'browser'), \
                patch.object(server, 'EvidenceReader', return_value=reader), \
                patch('contract_collector.collect_inventory', side_effect=interrupted_inventory):
            self.controller.work('start')
        self.assertEqual(self.controller.snapshot()['phase'], 'complete')
        self.assertIn('Full contract verification needs a retry', self.controller.snapshot()['message'])
        self.assertEqual([call.args[0] for call in api.call_args_list].count('/runs/today/apply'), 1)

    def test_origin_and_dns_rebinding_protection(self):
        handler = object.__new__(server.Handler)
        handler.headers = {'Host': f'127.0.0.1:{server.PORT}', 'Origin': server.ORIGIN}
        self.assertTrue(handler.permitted())
        for host, origin in [(f'evil.test:{server.PORT}',server.ORIGIN),(f'127.0.0.1:{server.PORT}','https://evil.test'),(f'127.0.0.1:{server.PORT}',None)]:
            handler.headers = {'Host': host, 'Origin': origin}
            self.assertFalse(handler.permitted())

    def test_monthly_report_uses_only_fixed_authenticated_actions(self):
        payload={'expected_revision':0,'configuration':{}}
        with patch.object(server,'request',return_value={'revision':1}) as api:
            result=server.monthly_report_command({'period':'2026-10','action':'draft','payload':payload})
        self.assertEqual(result,{'revision':1})
        api.assert_called_once_with('/monthly/2026-10/draft',payload)
        for data in ({'period':'../runs','action':'draft','payload':{}},
                     {'period':'2026-10','action':'apply','payload':{}},
                     {'period':'2026-13','action':'complete','payload':{}},
                     {'period':'2026-10','action':'draft','payload':{},'url':'https://example.com'}):
            with self.assertRaises(ValueError):server.monthly_report_command(data)

    def test_sheet_serial_due_dates_are_normalized_for_existing_invoices(self):
        from incremental import invoice_needed
        from datetime import date
        due = server.collector_due_dates({'SBC-RT-YPR': 46344, 'EMPTY': None})
        self.assertEqual(due['SBC-RT-YPR'], date(2026, 11, 18))
        self.assertIsNone(due['EMPTY'])
        self.assertFalse(invoice_needed('ES26OLD','SBC-RT-YPR','19/08/2026',{'ES26OLD'},due))
        self.assertTrue(invoice_needed('ES26OLD','SBC-RT-YPR','18/11/2026',{'ES26OLD'},due))


if __name__ == '__main__':
    unittest.main()
