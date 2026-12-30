# Deskflow calculations

Open `/deskflow` directly. There is no navigation entry, and `?view=deskflow`
does not open it. Screens and new review exports use proposed-value wording.
On the configured Windows PC, open SBC NAV Updater and connect the digital token.
Choose **Update Deskflow**, then sign in to IREPS if asked.
Deskflow and the auction scheduler share the live catalogue reader. The
scheduler publishes the upcoming list. Deskflow selects upcoming SBC lots
that still need a reserve price and retains their catalogue ID, time, rate
unit and duration for review. The two commands run independently.
The shared desktop connection handles IREPS; no browser extension or operator key
entry is needed in the web interface. MCDO and Deskflow serialize browser collection.

The private page has collection controls and an **Update desktop app** button.
After the one-time setup in `MCDO.md`, that button checks GitHub and updates the
Windows companion only when MCDO and Deskflow are idle. Update progress appears
on the page; updates are manual rather than scheduled. Collected commercial
records stay in the local database and are not included in progress responses.
The button waits for an active earnings update, collects pending lots, closed
history and contracts, then writes the configured commercial, parcel and catering
workbooks. Existing verified calculations are recomputed from their saved evidence;
new or changed evidence still requires a supported benchmark and exact identity.
Missing evidence is written as a workbook note. Existing values and working inputs
are preserved for unresolved rows, and absent lots are appended with blank values.
The result explicitly distinguishes calculated rows from rows needing evidence.
Backups, evidence/file revision checks, Excel locks, ambiguous duplicate checks and
rate-unit checks remain in force. Unrelated workbook content is preserved.

Evidence and audit entries persist in `%LOCALAPPDATA%/RPAssistant/rpassistant.sqlite`,
the existing desktop workspace. Reviews use revision checks to prevent overwriting
changes made since opening a lot. Collection commits only a completed scan; stopping
or failing a scan retains prior saved evidence. New history requires identity review
again. No IREPS award, signature, RP register or transaction is submitted by Deskflow.

The supplied Standard Conditions v2.0 are available at `/deskflow-standard-conditions-v2.pdf`. Clauses 4.4/6,
8, 10/14, 17/18 guide the award and contract-state evidence checks. Clause 11 has a
separate existing-contract fee calculator: no escalation during the first three
years, 10% compounded from year four, or 5% for the stated P&U BOT/ROMT exception.
The re-auction RP rules are retained from the existing local workbook logic and
require the policy/Finance/benchmark reference. SCC v2.0 is not presented as the
authority for those local RP percentages. Proposals remain drafts for approval.

Install with `scripts/install-mcdo-desktop.ps1` using the existing configured Python
and private operator key file. The installer copies the RP reader and rules along
with the desktop server. This PC uses the installed Node/Playwright runtime under
the user's runtime cache; its files must remain installed for catalogue collection.

Checks: `python -m unittest discover -s desktop-companion -p 'test_*.py' -v`,
the retained `RPAssistant/test_rules.py` suite, TypeScript and the Next.js production
build. Live verification includes pending catalogues, closed bid viewer form POSTs,
contract listing, browser connection and saved review downloads.

## DAR case register

Open Operations → DAR or choose DAR in DeskFlow. The shortcut redirects through both unlock screens. Leaving DAR clears the view and requests revocation. The backend checks both credentials on every register request. Grants expire after 15 minutes or with DeskFlow, whichever comes first. Five failed password attempts per minute per worker temporarily block further attempts.

### Server setup

- Apply Alembic revision 0040_dar after 0039_allocation_source before starting the updated application. For a fresh local database the existing startup table creation also covers DAR.
- Keep the existing DeskFlow configuration. Set DAR_VERIFIER and DAR_DATA_KEY on the backend only. For a new installation run `python backend/configure_dar.py` from the repository root and enter the independent password privately. Transfer the resulting two settings from backend/.env to the server secret store if using managed settings. Restart the backend and deploy the updated frontend together.
- Keep the original data key backed up with restricted access. Restore that key when migrating the database. Changing the password with the helper preserves the local key. Never generate a replacement key for existing records.
- To load cases, select Import workbook and confirm the case count. This sends the populated Sheet2 case fields to the shared encrypted register. It does not change the original workbook. Imports are atomic and reject duplicate file numbers. Status history begins at import or creation.
- Open cases include missing statuses. Closed, dropped, penalty advice issued and case closed, and cases closed but not dropped in the statement count as closed. Overdue is based on the manually entered due date. The DPO summary counts all cases and keeps incomplete classifications separate.
