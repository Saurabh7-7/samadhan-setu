# Samadhan Setu demo

This is a small community platform with a Python API, SQLite database, user registration, report tracking, an administrator dashboard, and a React timeline component.

## Run locally

From this folder, run:

```sh
python3 server.py
```

Then open <http://127.0.0.1:8000>. Python 3 is required to run the server. Node.js and npm are only needed when rebuilding the React timeline bundle. The server creates `samadhan_setu.db` in this folder the first time it starts.

## Configure administrator access

For the first setup, run the local setup prompt from this folder. It asks for the administrator ID and password without displaying the password as you type. Passwords must contain at least 14 characters.

```sh
python3 setup_admin.py
```

You can also configure or rotate the account through environment variables before starting the server:

```sh
SAMADHAN_ADMIN_ID=platform-admin SAMADHAN_ADMIN_PASSWORD='replace-this-with-a-long-unique-password' python3 server.py
```

Keep the password private; it is stored in the database as a salted PBKDF2 hash. If the variables are not set, the administrator account is disabled. Open <http://127.0.0.1:8000/admin.html> to sign in.

## User accounts

People can create an account or sign in at <http://127.0.0.1:8000/signin.html>. New reports are tied to the signed-in account and can be tracked at `/dashboard.html`. The admin dashboard can view all reports and update their progress; users can see only their own reports. Passwords are stored as salted PBKDF2 hashes and login sessions use random, HTTP-only cookies.

## Data model

The database stores user accounts, administrator credentials, hashed sessions, issue reports, their status and public-update history, contributor offers, and university affiliation requests. Signed-in users can offer mentoring, technical work, outreach, funding/materials, or research for a challenge; admins can accept or decline offers. Users can see the decision in their dashboard. Reports include a generated reference ID, owner account, community or district, issue category, description, optional photo, required latitude and longitude, status, and UTC creation time. User and admin APIs restrict access to each account role.

The report status timeline is rendered by a small React component, bundled locally with esbuild. Run `npm install` after checkout and `npm run build:timeline` after changing `src/ReportTimeline.jsx`.

This is suitable for a local prototype. A public deployment should add rate limiting, password reset, HTTPS, backups, and a privacy notice before accepting real community reports.
