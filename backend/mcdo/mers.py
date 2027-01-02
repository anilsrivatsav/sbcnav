"""Reconcile MERS receipts with persisted earnings and the current IREPS plan."""
import re
from decimal import Decimal, InvalidOperation
from .core import key, actual, entered, cell, literal, financial_year, day, serial

HEADS={'93061100':'RDN','93061200':'Mobile Assets','93061300':'OOH','93061700':'Other NFR','93061800':'ATM','93024800':'RT','93061500':'Entertainment-Sponsorship /Events/ branding'}
FILTERS=dict(zone='SWR',au='SBC',date_type='BILL_ENTRY_DATE',txn_status='ALL',payment_status='SUCCESS',payment_mode='ALL')
def money(x):
    try:
        d=Decimal(str(x))
        if d.is_finite() and d>=0 and d==d.quantize(Decimal('.01')):return d
    except InvalidOperation:pass
    raise ValueError('Invalid amount in MERS receipt.')

def reconcile(plan,grid,report,end):
    cutoff=day(end)
    start=cutoff.replace(year=cutoff.year-int(cutoff.month<4),month=4,day=1)
    if not isinstance(report,dict) or report.get('filters')!=FILTERS or report.get('start')!=start.isoformat() or report.get('end')!=cutoff.isoformat():
        raise ValueError('MERS verification missing or stale. Use the updated SBC NAV MCDO companion.')
    items=report['items']
    if not isinstance(items,list) or not report['count'] or len(items)>report['count']:
        raise ValueError('Incomplete MERS data.')
    last=max(i for i,r in enumerate(grid) if actual(r[19]))
    planned=[r for _,col,rows in plan['earnings'] if col==1 for r in rows]
    banks={}; invoices={}
    for r in grid[1:last+1]+planned:
        if not actual(r[19]) and not actual(r[18]):continue
        if key(actual(r[18])):banks.setdefault(key(actual(r[18])),[]).append(r)
        if key(actual(r[19])):invoices.setdefault(key(actual(r[19])),[]).append(r)
    added=[]; seen=set(); total=Decimal(0); skipped=matched=0
    for x in sorted(items,key=lambda a:(day(a['bill']),a['uid'])):
        code=x['head']; bank=key(x['bank']); inv=key(x['invoice']); d=day(x['bill'])
        if (x['status']!='Success' or code not in HEADS or not start<=d<=cutoff or not bank or not inv
            or not x['uid'] or not x['firm'].strip() or not d<=day(x['paid'])<=cutoff):
            raise ValueError('Review MERS bill, firm, payment or allocation data.')
        if seen.intersection({x['uid'],bank,inv}):raise ValueError('Repeated identifier within MERS. Review before posting.')
        seen.update({x['uid'],bank,inv})
        base=money(x['base']); tax=sum(money(x[k]) for k in ('igst','cgst','sgst','ugst'))
        gross=money(x['total'])
        if not base or abs(base+tax-gross)>Decimal('.01'):raise ValueError('MERS tax mismatch on '+inv)
        if re.search(r'(^|[^A-Z])(SD|EMD|SECURITYDEPOSIT|DEPOSIT)([^A-Z]|$)',inv):
            skipped+=1
            continue
        if bank in banks or inv in invoices:
            rows=banks.get(bank,[])
            if len(rows)!=1 or len(invoices.get(inv,[]))!=1 or key(actual(rows[0][19]))!=inv:
                raise ValueError('MERS bank or invoice conflict on '+inv)
            row=rows[0]
            if str(actual(row[26]))!=code or abs(sum(Decimal(str(actual(row[j]) or 0)) for j in (9,10,11))-base)>Decimal('.005'):
                raise ValueError('MERS amount or allocation differs for '+inv)
            matched+=1
            continue
        n=last+2+len(planned)+len(added)
        if n<=len(grid) and any(entered(c)!='' for c in grid[n-1]):raise ValueError('Earnings append area occupied.')
        if financial_year(d)!=str(actual(grid[last][0])):raise ValueError('Configure the new financial year before MERS import.')
        penalty='PENALT' in inv or re.search(r'(^|/)PEN(/|$)',inv)
        group=HEADS[code]
        values=[financial_year(d),d.strftime('%B'),serial(d),'NFR',group,group if group in ('ATM','RDN') else None,group,'M',x['firm'],
                None if penalty else float(base),float(base) if penalty else None,None,
                f'=J{n}+K{n}',f'=M{n}+L{n}',f'=O{n-1}+N{n}',f'=P{n-1}-N{n}',float(gross-base),f'=N{n}+Q{n}',
                x['bank'],x['invoice'],'MERS '+x['uid']+' | Paid '+x['paid'][:10],x['gstin'],None,None,'Z-'+code[3:6],None,int(code),None]
        added.append([cell(v) if j in (12,13,14,15,17) else literal(v) for j,v in enumerate(values)])
        total+=base
    if added:
        first=last+2+len(planned)
        plan['earnings'].append((first,1,added))
        plan['formats'].append(('earnings',f'A{last+1}:AB{last+1}',f'A{first}:AB{first+len(added)-1}'))
    summary=plan['summary']
    summary.update(mers_success=report['count'],mers_matched=matched,mers_deposits=skipped,mers_added=len(added),mers_amount=float(total),mers_through=report['end'])
    summary['earnings_amount']=round(summary['earnings_amount']+float(total),2)
    return plan
