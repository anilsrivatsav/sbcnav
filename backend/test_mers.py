import unittest
from mcdo.mers import reconcile,FILTERS
from mcdo.core import literal,entered
class TestMers(unittest.TestCase):
 def test_reconcile(self):
  x=dict(uid='unique',firm='Test',head='93061700',bill='04-05-2026',invoice='PENALTY/001',base='100',cgst='9',sgst='9',igst='0',ugst='0',status='Success',total='118',bank='abc',gstin='',paid='13-06-2026 12:00:00')
  report=dict(filters=FILTERS,start='2026-04-01',end='2026-12-31',count=2,items=[x,dict(x,bank='def',uid='two',invoice='DPJ/RR/SD')])
  row=[{} for _ in range(28)]
  row[0]=literal('2026-27');row[19]=literal('ES1')
  grid=[[{}]*28,row]
  def run(r):
   return reconcile(dict(summary={'earnings_amount':0},earnings=[],formats=[]),grid,r,'31/12/2026')
  a=run(report)
  self.assertEqual(a['summary']['mers_added'],1)
  self.assertEqual(a['summary']['mers_deposits'],1)
  receipt=a['earnings'][0][2][0]
  self.assertEqual([entered(receipt[i]) for i in (1,10,16,24)],['May',100,18,'Z-617'])
  grid.append(receipt)
  self.assertEqual(run(report)['summary']['mers_added'],0)
  for bad in (None,dict(report,end='2026-12-30'),dict(report,items=[x,x]),dict(report,items=[dict(x,status='Pending')]),dict(report,items=[dict(x,total='119')])):
   with self.assertRaises(ValueError):run(bad)
