# Railway Dashboard

FastAPI, Next.js, PostgreSQL, and Flutter applications for railway station,
commercial contract, catering, earnings, passenger amenity, sanctioned work, and
offline inspection workflows.

## Portable Docker runtime

The recommended runtime needs only Docker Desktop:

```powershell
railctl.cmd up
```

This builds and starts PostgreSQL, FastAPI, and Next.js, applies Alembic
migrations, restores `backups/bootstrap.dump` on the first database creation, and
waits for service health checks.

See [PORTABLE_SETUP.md](PORTABLE_SETUP.md) for standalone, central-server,
frontend-only client, backup, restore, networking, and APK build instructions.

## Existing Windows runtime

Double-click `Rail Dashboard Control.cmd` to manage the locally installed
PostgreSQL service, FastAPI, Next.js, logs, and Flutter APK builds without Docker
or Codex.

## Catering data refresh

The catering refresh reads only `UNITS BASE DATA` and `EARNINGS BASE DATA` from
the spreadsheet configured by `CATERING_SPREADSHEET_ID`. In the Next.js
Contracts workspace, use **Refresh catering data** to validate, deduplicate,
reconcile, and commit the source in one PostgreSQL transaction.

- `POST /api/catering/sync?dry_run=true` validates without writing.
- `POST /api/catering/sync` updates PostgreSQL.
- `GET /api/catering/sync-history` returns recent sync outcomes.

## Unified contract registry

The contract registry combines the E-auction workbook with the existing
commercial and catering contract tables. It stores contract identity,
contractor, station/train/other asset scope, lifecycle history, payment
schedules, and actual payments separately.

- Web workspace: `http://localhost:3000/contracts`
- `GET /api/contracts?status=running` lists one lifecycle view.
- `GET /api/contracts/summary` returns status counts and contract value.
- `GET /api/contracts/{contract_id}` returns the nested contract JSON used by
  Next.js and Flutter.
- `POST /api/contracts/import` accepts the E-auction workbook and also
  backfills existing Rail Inspect contract records.

The PostgreSQL migration is `0027_contract_registry`.

## Historical publicity earnings

The Publicity workspace includes Main Sheet-only workbook imports, financial
year totals, monthly trends, policy/head filters, common-month comparisons,
and a searchable receipt ledger with CSV export. A dedicated view is available
at `/publicity-earnings`. Apply migration `0030_publicity_earnings` before import.
See [PUBLICITY_EARNINGS.md](PUBLICITY_EARNINGS.md) for source analysis, API,
versioned import behaviour, validation and Oracle deployment instructions.

## MCDO web updater

The MCDO tab (`/?view=mcdo` or `/mcdo`) controls IREPS authentication through
the browser connector, saved previews, Google Sheets updates and verified
Master/Main Sheet imports into Oracle PostgreSQL. It also provides the
monthly commercial earnings report and update history. Apply migration
`0031_mcdo_sync` and configure operator/Google access before enabling writes.
See [MCDO.md](MCDO.md) for setup, recovery and production verification.

## Work Allocation & Feedback

Open the sidebar link or visit `/work-allocation`. This team register uses
PostgreSQL independently of Sanctioned Works. Run `alembic upgrade head`
from backend before starting the updated API. The register opens directly
without a name or team access key. Anyone can read the active register and
post feedback with an optional TDC. Adding, importing, viewing full records,
editing, deleting and accessing Trash require the shared password. Configure
`WORK_ALLOCATION_PASSWORD_HASH` on the API host. Without it these actions
are disabled. Generate the value from the backend directory using a long
random URL-safe password and restart the API after updating its environment.

```sh
DATABASE_URL=sqlite:///:memory: python -c 'from allocations import password_hash; from getpass import getpass; print(password_hash(getpass()))'
```

Use HTTPS, allow the Vercel origin in CORS_ORIGINS and build the frontend with
NEXT_PUBLIC_API_URL pointing at that API. Deploy both components.

For a one-time migration, download the desired sheet tab as UTF-8 CSV.
Use Import CSV, check the column selections and preview, then confirm.
Each batch accepts 1–1,000 records up to 5 MB. Task and assignee are
required. Optional fields are due date (YYYY-MM-DD), status (Assigned,
In progress or Completed) and feedback. Other columns are omitted.
Keep the original workbook. Imports append rows without deduplication
and do not sync changes back to Sheets.

For the Bengaluru Commercial register, choose **Import Excel** instead.
The first sheet must have an Assignment of Works title dated DD-MM-YYYY in B1.
Column A holds serial numbers and B contains officer headings, category
headings and assignment descriptions. The recognized headings are in
`frontend/app/work-allocation/workbook.ts`. Review the expandable officer
groups before importing. Repeated serial numbers and unnumbered descriptions
are retained. Entries start as Assigned without a deadline or feedback.
The date and original Excel row identify each imported entry. Importing
overlapping rows for the same date rejects the entire batch. Edit existing
entries in the register instead of reimporting a revised workbook.
