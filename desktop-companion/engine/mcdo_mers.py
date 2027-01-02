"""Local MERS collection for the SBC NAV MCDO companion only."""
import re, html, time
import threading
from datetime import datetime
from contextlib import suppress
from state_store import read_state, write_state

BASE='https://mers.indianrailways.gov.in/MERS/Jspforms/MSCPR/'
HEADS={'93061100','93061200','93061300','93061700','93061800','93024800','93061500'}
FILTERS=dict(zone='SWR',au='SBC',date_type='BILL_ENTRY_DATE',txn_status='ALL',payment_status='SUCCESS',payment_mode='ALL')

def parse(raw, start, end):
    for name in ('date_type','txn_status','payment_status','payment_mode'):
        if "$('#%s').val(\"%s\")"%(name,FILTERS[name]) not in raw:
            raise ValueError('MERS did not confirm the requested '+name)
    for field,value in [('fromdate',start),('todate',end)]:
        if not re.search('id="'+field+'"[^>]+value=[\'"]'+value,raw):
            raise ValueError('MERS bill dates did not verify.')
    items=[]
    count=0
    for tr in re.finditer(r'<tr id="main-row-.*?</tr>',raw,re.S):
        cells=[html.unescape(re.sub('<[^>]*>','',v)).strip() for v in re.findall(r'<td[^>]*>(.*?)</td>',tr[0],re.S)]
        count+=1
        if len(cells)!=31 or cells[0]!=str(count) or cells[2:4]!=['SWR','SBC'] or cells[23]!='Success':
            raise ValueError('Unexpected MERS row or payment status. Review the report.')
        if cells[10] in HEADS:
            items.append({k:cells[i] for k,i in dict(uid=1,firm=6,gstin=7,head=10,bill=11,invoice=12,
                base=16,igst=17,cgst=18,sgst=19,ugst=20,total=21,status=23,bank=24,paid=25).items()})
    if not count or count!=raw.count('id="main-row-') or '</html>' not in raw.lower():
        raise ValueError('MERS returned an empty or incomplete report. Sign in and retry MERS.')
    return dict(filters=FILTERS,start=start,end=end,count=count,items=items)

def collect(context, controller, through):
    day=datetime.strptime(through,'%d/%m/%Y').date()
    start=day.replace(year=day.year-int(day.month<4),month=4,day=1).isoformat()
    end=day.isoformat()
    page=next((tab for tab in context.pages if tab.url.startswith(BASE)), None)
    created=page is None
    if created:
        page=context.new_page()
    try:
        page.bring_to_front()
        if not page.locator('#user_def, #entered_captcha').count():
            page.goto(BASE+'COMPREHENSIVE_REPORT_OPEN.xhtml',wait_until='domcontentloaded',timeout=60000)
        if not page.locator('#mersformscroll #date_type').count():
            controller.save(phase='login',message='Sign in as Railway Authority in the MERS Chrome tab. Complete the security code and any OTP prompt there.')
            if not page.url.startswith(BASE) or not page.locator('#user_def, #entered_captcha').count():
                page.goto(BASE+'login.action',wait_until='domcontentloaded')
            role=page.locator('#user_def')
            if role.count() and role.locator('option:checked').inner_text().strip()!='Railway Authority':
                role.select_option(label='Railway Authority')
            deadline=time.monotonic()+1200
            while not (page.url.startswith(BASE) and page.locator('a[href*="OFFICER_REPORT_PAGE"]').count()):
                controller.checkpoint()
                if time.monotonic()>deadline:
                    raise ValueError('MERS sign-in timed out. Choose Retry MERS to try again.')
                page.wait_for_timeout(1000)
            page.goto(BASE+'COMPREHENSIVE_REPORT_OPEN.xhtml',wait_until='domcontentloaded')
        controller.checkpoint()
        controller.save(phase='collecting',message='Reading MERS successful SWR/SBC bill entries from '+start+' to '+end)
        if not page.url.startswith(BASE):raise ValueError('Unexpected MERS report destination.')
        # Download the table without rendering thousands of interactive rows.
        raw=page.evaluate("""async args=>{
          const f=document.querySelector('form#mersformscroll');
          if(!f || f.zone.value!=='SWR' || f.au.value!=='SBC') throw Error('Wrong MERS unit');
          const data=new URLSearchParams(new FormData(f));
          for(const [k,v] of Object.entries(args))data.set(k,v);
          const res=await fetch('COMPREHENSIVE_REPORT_GET',{method:'POST',body:data,redirect:'error',signal:AbortSignal.timeout(180000)});
          if(!res.ok) throw Error('Report unavailable');
          return res.text();
        }""",dict(FILTERS,fromdate=start,todate=end))
        result=parse(raw,start,end)
        if created:
            with suppress(Exception):
                page.close()
        return result
    except (ValueError, InterruptedError):raise
    except Exception:
        raise RuntimeError('MERS could not verify the report. Check the Railway Authority session and choose Retry MERS.') from None


class MersUpdate:
    def __init__(self, state_path, controller, request, browser, playwright, now):
        self.state_path = state_path
        self.controller = controller
        self.request = request
        self.browser = browser
        self.playwright = playwright
        self.now = now
        self.thread = None
        self.cancelled = threading.Event()
        self.state = read_state(state_path)
        if self.state.get('phase') in ('connecting', 'login', 'collecting', 'waiting', 'applying'):
            self.state.update(phase='interrupted', message='MERS was interrupted. Retry to check saved progress.')

    def save(self, **values):
        with self.controller.lock:
            self.state.update(values)
            write_state(self.state_path, self.state)

    def snapshot(self):
        return {**self.state, 'busy': bool(self.thread and self.thread.is_alive())}

    def checkpoint(self):
        if self.cancelled.is_set():
            raise InterruptedError('MERS stopped before applying the update.')

    def command(self, action):
        with self.controller.lock:
            if action == 'mers-cancel':
                if not self.snapshot()['busy'] or self.state.get('phase') == 'applying':
                    raise RuntimeError('MERS cannot stop while applying verified receipts.')
                self.cancelled.set()
                return
            if self.snapshot()['busy']:
                raise RuntimeError('A MERS update is already running.')
            self.cancelled.clear()
            self.save(phase='connecting', error=None, message='Opening MERS in the updater Chrome window…')
            self.thread = threading.Thread(target=self.work, daemon=True)
            self.thread.start()

    def wait_for_writer(self):
        deadline = time.monotonic() + 1200
        while True:
            with self.controller.lock:
                self.checkpoint()
                regular = self.controller.thread
                if not regular or not regular.is_alive():
                    self.save(phase='applying', message='Updating and verifying MERS receipts in Earnings and Oracle…')
                    return
                if self.state['phase'] != 'waiting':
                    self.save(phase='waiting', message='MERS receipts verified. Waiting for regular MCDO to finish.')
            if time.monotonic() >= deadline:
                raise RuntimeError('Regular MCDO is still active. Retry MERS when it finishes.')
            self.cancelled.wait(1)

    def work(self):
        try:
            saved = self.state.get('run') or {}
            run = self.request('/runs/' + saved['run_id']) if saved.get('state') in ('preview_ready', 'applying', 'needs_review', 'paused') else None
            if run and run['state'] == 'complete':
                self.finish(run)
                return
            through = self.now().strftime('%d/%m/%Y')
            if run and run['state'] != 'applying' and (
                self.state.get('through') != through or (run.get('error') or '').startswith(
                    ('The sheet was edited since this preview', 'A sheet changed before DB import')
                )
            ):
                run = None
            if not run:
                with self.playwright() as pw:
                    chrome = self.browser(pw, {'mers_only': True}, lambda message: self.save(message=message))
                    report = collect(chrome.contexts[0], self, through)
                self.wait_for_writer()
                run = self.request('/runs', {'mode': 'mers'})
                run = self.request('/runs/' + run['run_id'] + '/evidence', {'run_id': run['run_id'], 'mers': report})
                self.save(through=through, run=run)
            else:
                self.wait_for_writer()
            if run['state'] != 'applying':
                self.request('/runs/' + run['run_id'] + '/apply', {})
            while True:
                run = self.request('/runs/' + run['run_id'])
                self.save(run=run)
                if run['state'] != 'applying':
                    break
                time.sleep(3)
            if run['state'] != 'complete':
                raise RuntimeError(run.get('error') or 'MERS needs review. Retry checks the saved update.')
            self.finish(run)
        except InterruptedError as exc:
            self.save(phase='cancelled', message=str(exc))
        except Exception as exc:
            self.save(phase='error', message='MERS update stopped.',
                      error=str(exc).split('\nCall log:', 1)[0][:1500])

    def finish(self, run):
        added = run['summary']['mers_added']
        self.save(phase='complete', run=run, error=None,
                  message=f'MERS verified through {run["summary"]["mers_through"]}. New receipts added: {added}.')
