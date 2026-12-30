# DAR case register
Open Operations > DAR or /dar. DAR uses an independent password and a 15-minute session.
### Server setup

- Apply Alembic revision 0040_dar after 0039_allocation_source before starting the updated application. For a fresh local database the existing startup table creation also covers DAR.
- Set DAR_VERIFIER and DAR_DATA_KEY on the backend only. For a new installation run `python backend/configure_dar.py` from the repository root and enter the independent password privately. Transfer the resulting two settings from backend/.env to the server secret store if using managed settings. Restart the backend and deploy the updated frontend together.
- Keep the original data key backed up with restricted access. Restore that key when migrating the database. Changing the password with the helper preserves the local key. Never generate a replacement key for existing records.
- To load cases, select Import workbook and confirm the case count. This sends the populated Sheet2 case fields to the shared encrypted register. It does not change the original workbook. Imports are atomic and reject duplicate file numbers. Status history begins at import or creation.
- Missing statuses are shown separately from open and closed cases. Closed, dropped, penalty advice issued and case closed, and cases closed but not dropped in the statement count as closed. Overdue is based on the manually entered due date. The DPO summary counts the filtered selection and keeps incomplete classifications separate.
