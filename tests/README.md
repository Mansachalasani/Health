# Web acceptance checks

Use a dedicated test database. These checks create persistent synthetic records, grant and revoke test consent, and upload and remove a test document. Never use production credentials. Do not run the consent tests concurrently.

Start the app on port 3000. Set HB_QA_ACCOUNTS to an absolute path outside the repository containing a protected JSON object. Keys "0" through "4" each map to an object with email and password. In order, use two separate patients, a doctor with one private clinic, an unrelated organization administrator and an application administrator. Start with neither patient assigned to the doctor. Use confirmed accounts and a dedicated dataset with exactly two patients. Never commit that file.

With the web server's Python requirements installed, run these commands from the repository root, one at a time.

```sh
python tests/probe.py
python tests/access.py
python tests/check.py
python -m pip install playwright
python tests/routes.py
python tests/forms.py
python tests/offline.py
```

The browser scripts use Chromium at /usr/bin/chromium. Run only on an isolated test machine. Network retries during intentional offline simulation are expected. A successful reconnect requires the record to appear in the live database exactly once.

| Area | What the checks exercise |
| --- | --- |
| Database | Login, patient boundaries, prohibited role and invitation actions, private upload, signed link creation, prescription insert and cleanup |
| Clinical workflow | Consent, doctor chart access, visit creation, edit ownership, invalidation and re-indexing, revocation |
| AI | Embedding and search against live PostgreSQL, saved turns, emergency and scope handling, patient and doctor chat in Chromium |
| Navigation | Four role dashboards and primary tabs, mobile registration entry, signed-out route guard |
| Offline | Capture, reconnect, duplicate replay check |

These tests do not prove clinical safety. They do not cover every settings control, destructive administration, email delivery, complete account lifecycle, load, long-running offline conflicts, full bot-to-bot evaluations, deployment or native platforms.
