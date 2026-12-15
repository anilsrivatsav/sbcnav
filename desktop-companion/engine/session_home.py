"""Prefer the authenticated IREPS application already open in this profile."""
from urllib.parse import urlsplit


def authenticated_home(context, fallback):
    for page in context.pages:
        try:
            parsed=urlsplit(page.url)
            application=parsed.path.split('/')[1]
            if (parsed.scheme!='https' or parsed.hostname not in ('ireps.gov.in','www.ireps.gov.in')
                    or parsed.port not in (None,443) or application not in ('epsn','epsr')):
                continue
            if page.locator('a[href*="/logout.do"]').count():
                return f'https://{parsed.netloc}/{application}/home/showHome.do'
        except Exception:
            # A closed/navigating page is not evidence that the whole login expired.
            continue
    return fallback
