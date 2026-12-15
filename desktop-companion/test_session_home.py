import unittest
from types import SimpleNamespace
from engine.session_home import authenticated_home


class Page:
    def __init__(self,url,signed=True):self.url=url;self.signed=signed
    def locator(self,selector):return SimpleNamespace(count=lambda:int(self.signed))


class SessionHomeTests(unittest.TestCase):
    def test_reuse_signed_in_epsr_despite_public_or_unrelated_tabs(self):
        context=SimpleNamespace(pages=[Page('https://www.ireps.gov.in/',False),Page('https://web.whatsapp.com/'),
            Page('https://www.ireps.gov.in/epsr/home/userLoginAction.do')])
        self.assertEqual(authenticated_home(context,'fallback'),'https://www.ireps.gov.in/epsr/home/showHome.do')

    def test_old_application_and_existing_no_login_fallback(self):
        context=SimpleNamespace(pages=[Page('https://ireps.gov.in/epsn/commAuction/catalogue.do')])
        self.assertEqual(authenticated_home(context,'fallback'),'https://ireps.gov.in/epsn/home/showHome.do')
        context.pages=[Page('https://www.ireps.gov.in/epsr/home/showHome.do',False)]
        self.assertEqual(authenticated_home(context,'fallback'),'fallback')

    def test_never_select_foreign_insecure_or_wrong_application(self):
        for url in ['https://www.ireps.gov.in.evil.example/epsr/home', 'http://www.ireps.gov.in/epsr/home',
                    'https://www.ireps.gov.in:9999/epsr/home','https://www.ireps.gov.in/other/home']:
            self.assertEqual(authenticated_home(SimpleNamespace(pages=[Page(url)]),'fallback'),'fallback')
