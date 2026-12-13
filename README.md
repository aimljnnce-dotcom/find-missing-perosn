# FindHope – Missing Person Finder

A prototype built with HTML, CSS, vanilla JavaScript, and Node.js. Citizen accounts, police sessions, missing-person cases, case history, audit records, and notifications are managed by the backend; the case data is stored in SQLite.

## Run locally
1. Install Node.js 20 or newer.
2. Open PowerShell in the project folder and run:

```powershell
cd C:\Users\HELLO\Desktop\missing_person_finder\missing_person_finder
npm install
npm start
```

3. Open `http://localhost:3000`.

Optional: copy `.env.example` to `.env` to configure the port or SQLite database path:

```powershell
Copy-Item .env.example .env
```

Run the tests with:

```powershell
npm test
```

Do not open `index.html` directly or with Live Server: sign-in and case workflows require the backend API.

## Demo logins
- Citizen account: `citizen@example.com` / `citizen123`

### Police demo accounts

Police sign-in requires the account email, police ID, and password. These are public demo credentials only:

| Email | Police ID | Password |
|---|---|---|
| `police01@example.com` | `FH-POLICE-01` | `police01` |
| `police02@example.com` | `FH-POLICE-02` | `police02` |
| `police03@example.com` | `FH-POLICE-03` | `police03` |
| `police04@example.com` | `FH-POLICE-04` | `police04` |
| `police05@example.com` | `FH-POLICE-05` | `police05` |
| `police06@example.com` | `FH-POLICE-06` | `police06` |
| `police07@example.com` | `FH-POLICE-07` | `police07` |
| `police08@example.com` | `FH-POLICE-08` | `police08` |
| `police09@example.com` | `FH-POLICE-09` | `police09` |
| `police10@example.com` | `FH-POLICE-10` | `police10` |

Citizen registration requires a valid email and mobile number in E.164 format (for example `+919876543210`). Citizen passwords are stored as salted scrypt hashes in SQLite. On the first run, existing accounts in `data/citizens.json` are imported into the SQLite database.

Police sign-in checks the email, police ID, and password on the server. Password fields are masked by default and have a Show/Hide control. Use Change password to verify the current credentials before saving a new password. Demo accounts and passwords are public examples and must not be used in production.

## Included
- Separate citizen and police login portals.
- Missing-person report form with image upload and preview.
- Found-person information form.
- Citizen dashboard to find owned cases by Case ID, view status history and assigned officer/station, and receive case notifications.
- Police case management with search by Case ID/person/location, verification, status and remarks updates, and audit history.
- Case timeline covering Report Submitted, Under Verification, FIR Registered, Investigation Started, Person Found, and Case Closed.
- Missing-person reports remain private until police verification and are published only after approval.
- Public report search does not require sign-in.
- Found-person reports remain in browser localStorage for this prototype.

## Case module files
- `db/schema.sql` defines the citizens, police officers, missing people, cases, status history, notifications, and audit log tables and their relationships.
- `database.js` opens SQLite, enables foreign keys, and applies the schema.
- `server.js` initializes the database, migrates existing citizen accounts, and enforces sign-in and citizen/police authorization for case APIs.
- `index.html`, `script.js`, and `case-status.css` provide the citizen tracking dashboard, police case manager, timeline, search, and notifications.

The database is created automatically at `data/findhope.sqlite` (or the `DB_PATH` set in `.env`). To run the focused integration tests, use `npm test`.

### Case API
- `POST /api/cases` — authenticated citizen creates a case; the server generates its Case ID.
- `GET /api/cases` — returns only the signed-in citizen's cases, or all/search-filtered cases for police.
- `POST /api/cases/:caseId/verify` — police verifies and publishes a submitted case.
- `POST /api/cases/:caseId/status` — police records an allowed status and investigation remark.
- `GET /api/notifications` — citizen reads their own case notifications.
- `GET /api/public/reports` — public directory of verified cases, with private contact and police notes excluded.

## Important limitations and deployment requirements
This is an educational prototype, **not an official police complaint portal**. It does not send reports to a police department or verify identities. The included police identities and credentials are demo accounts only. Case data is stored on the server in SQLite; found-person reports still use browser localStorage and are not shared between browsers. Existing missing-person demo records in localStorage are not automatically migrated to SQLite. Sessions are held in server memory and users must sign in again after a server restart.

For public deployment, use HTTPS, a production database and secret manager, durable session storage, stronger operational monitoring and rate limiting, audit logs, file validation/scanning, consent and retention rules, and an authorized police workflow. Do not publish sensitive complainant contact details, police notes, or vulnerable persons' photographs publicly. Coordinate with the relevant police department and follow applicable Indian law and official reporting procedures. For urgent cases, contact local police directly; this site does not replace an official missing-person complaint.
