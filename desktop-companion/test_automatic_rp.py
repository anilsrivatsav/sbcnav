from datetime import date
from unittest import TestCase

from rp.automatic import calculate_draft, draft_inputs
from rp.verifier import verify


class AutomaticRPTest(TestCase):
    def setUp(self):
        self.source = 'https://www.ireps.gov.in/epsn/commAuction/showLotDetail.do'
        self.today = date(2026, 12, 2)
        self.lot = self.event('2026-12-15', 'CURRENT', 'RP Pending')
        self.history = dict(complete=True, from_date='2022-01-01', to_date=str(self.today), collected_at=str(self.today))

    def event(self, day, catalogue, outcome):
        lot = 'PARKING-SBC-TK-MX-1-26-2'
        unit = 'Annual Licensing Fee'
        details = dict(lot=lot, source=self.source, asset='PARKING-SBC-TK-MX-1',
                       category='Parking - Mixed', description='Tumakuru parking', location='Tumakuru',
                       duration='3 Years', escalation=['no', '-', '-'], priority='no', instructions='--',
                       documents=['/ireps/upload/leaseAuction/lot/12026/1/conditions.pdf'], unit=unit,
                       start='06/01/2027', trips='1096')
        return dict(lot=lot, catalogue=catalogue, start=day, date=day,
                    source=self.source, outcome=outcome, rate_unit=unit, category='Parking - Mixed', lot_details=details)

    def workbook(self, event, value='810417.91'):
        values = {'L':event['lot'], 'N':event['catalogue'], 'E':value,
                  'F':'Historical calculation reviewed.', 'G':event['rate_unit']}
        return dict(book='commercial', sheet='Table1', row=17, file='rp.xlsx',
                    cells={'A':{'date':event['date']}, **{key:{'value':value} for key,value in values.items()}})

    def test_two_rejections_reduce_once_and_withdrawal_does_not_count(self):
        new = self.event('2026-11-23', 'LATEST', 'Rejected')
        earlier = self.event('2026-11-03', 'FIRST', 'Rejected')
        withdrawn = self.event('2026-11-10', 'WITHDRAWN', 'Withdrawn')
        rows = [self.workbook(new)]
        inputs, matched, issue = draft_inputs(self.lot, [new, withdrawn, earlier], rows, [], self.history, str(self.today))
        self.assertEqual(issue, '')
        result = calculate_draft(self.lot, matched, inputs)
        self.assertEqual(result.rp, '729376.12')
        self.assertIn('2026-11-03 and 2026-11-23', result.justification)
        self.assertLessEqual(len(result.justification), 300)
        checks = verify(dict(key='key', revision='rev', lot=self.lot, auctions=matched,
                             inputs=inputs, contract={}, result=vars(result)),
                        dict(ids=['key'], count=1, complete=True, collected_at=str(self.today)), self.history, today=self.today)['checks']
        self.assertEqual([c for c in checks if c['state']=='fail'], [])

    def test_rate_unit_or_scope_change_has_a_specific_reason(self):
        new = self.event('2026-11-23', 'LATEST', 'No Bids')
        new['lot_details']['documents'] = ['/ireps/upload/leaseAuction/lot/12026/2/different.pdf']
        inputs, _, reason = draft_inputs(self.lot, [new], [self.workbook(new)], [], self.history, str(self.today))
        self.assertFalse(inputs)
        self.assertIn('LATEST', reason)
        self.assertIn('changed conditions', reason)

    def test_running_signed_lar_uses_signed_rate_and_checks_term_dates(self):
        sold = self.event('2026-07-02', 'SOLD', 'Sold')
        agreement = dict(contract='EXACT', source=self.source, listing={'Contractor':'Operator','Status':'LIVE'}, fields={
            'asset_code':self.lot['lot_details']['asset'], 'catalogue':sold['catalogue'], 'lot':sold['lot'],
            'rate_unit':sold['rate_unit'], 'agreement_rate':'1030000', 'contract_value':'1215400',
            'contract_start_iso':'2026-08-23', 'planned_contract_end_iso':'2027-01-05'})
        inputs, matched, issue = draft_inputs(self.lot, [sold], [], [agreement], self.history, str(self.today))
        self.assertEqual(issue, '')
        self.assertEqual(calculate_draft(self.lot, matched, inputs).rp, '1030000.00')
        agreement['fields']['planned_contract_end_iso']='2027-01-06'
        inputs, _, reason = draft_inputs(self.lot, [sold], [], [agreement], self.history, str(self.today))
        self.assertFalse(inputs)
        self.assertIn('contract dates', reason)
