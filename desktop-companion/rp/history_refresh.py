"""Reuse proven history only for the same covered lot codes."""
from datetime import date, timedelta


def retry_connection(error, attempt, cancelled):
    message=str(error).lower()
    return not cancelled and attempt<3 and any(text in message for text in (
        'target page, context or browser has been closed', 'connection closed',
        'websocket', 'econnreset', 'epipe', 'open updater chrome connection did not respond',
        'page.goback: timeout', 'page.goto: timeout',
        # Catalogues can enter the closed folder while pagination is in flight.
        # Re-read its count with saved catalogue checkpoints; never waive coverage.
        'incomplete catalogue scan: checked', 'ireps signed-in controls did not load',
        'ireps page did not finish loading', 'ireps auctions menu did not load',
        'locator.click: timeout', 'execution context was destroyed'))


def retry_read(action, error, attempt, cancelled):
    return action in ('collect','history','contracts','workbook-history','schedule-pdf') and retry_connection(error,attempt,cancelled)


def refresh_start(previous, lot_codes, default_start, end):
    try:
        if not previous or not previous.get('complete') or previous.get('reader_version') != 2:
            return None
        if not set(lot_codes).issubset(previous.get('lot_codes', [])):
            return None
        first = date.fromisoformat(previous['from_date'])
        last = date.fromisoformat(previous['to_date'])
        if first > date.fromisoformat(default_start) or not first <= last <= date.fromisoformat(end):
            return None
        baseline = previous.get('baseline_coverage') or previous.get('coverage') or {}
        for report in (baseline, previous.get('coverage') or {}):
            visited = report.get('visited', [])
            expected = report.get('expected')
            if not report.get('complete') or type(expected) is not int or expected != len(visited) or len(set(visited)) != expected:
                return None
        # Recheck recent decisions, while retaining the completed historical evidence.
        return max(first, last - timedelta(days=30)).isoformat()
    except (ValueError, TypeError, KeyError):
        return None
