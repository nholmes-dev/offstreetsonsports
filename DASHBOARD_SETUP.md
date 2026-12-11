# Off Streets On Sports — dashboard preview

## Scope
This branch adds D1-backed website submissions, manual enquiries, a protected owner dashboard, workflow stages, quote/deposit tracking, dates, courier/tracking, private notes, secure customer links, two-way order messages and optional private artwork storage. Facebook reviews and the public website design are unchanged.

The dashboard is at /admin; the customer portal is /order/:reference#secret. The production admin subdomain is supported by the router but is NOT configured automatically. Customer amendments are requests in the message thread, not edits to the original submitted specification. Messages and status changes do not send email automatically. No payments are collected by the application.

## Preview configuration (do not enable on production yet)
Use Cloudflare Workers & Pages, select the existing Pages project, and configure **Preview** only. Keep production separate. Do not enter genuine customer data in preview. Preview settings may apply to other preview branches too.

1. Create a D1 database named oss-orders-preview. Apply all SQL migrations in numerical order (0001–0004). If the first three have already been applied, run only 0004. In a local checkout of this branch, authenticated to the correct Cloudflare account, run:
   `npx wrangler d1 execute oss-orders-preview --remote --file=migrations/0001_orders.sql`
   `npx wrangler d1 execute oss-orders-preview --remote --file=migrations/0002_order_history.sql`
   `npx wrangler d1 execute oss-orders-preview --remote --file=migrations/0003_quotes_and_actions.sql`
   `npx wrangler d1 execute oss-orders-preview --remote --file=migrations/0004_admin_auth.sql`
   Verify the database name/account before running the commands. Alternatively execute the migration SQL from the D1 console if supported.
2. In the Pages project's Settings > Bindings, add D1 binding **DB** pointing to oss-orders-preview.
3. Optional: create a private R2 bucket oss-artwork-preview (no public URL or public access). Bind it as **ARTWORK**. R2 may require billing setup even when usage is within the free allowance. If omitted, uploads are disabled. The API permits PNG, JPEG and PDF only, at most 5 MB each and 10 files per order; files are downloaded as attachments, not executed or rendered in the portal. File-signature checks are not malware scanning.
4. No Cloudflare Zero Trust or Access subscription is needed. Generate two independent 32-byte random hex strings locally (see below). Store them as encrypted Preview secrets ADMIN_AUTH_PEPPER and ADMIN_SETUP_TOKEN. The latter is a temporary, one-time setup code. The former must remain secret and stable; changing it invalidates password verification.
5. Create a Turnstile widget for the preview hostname. Use real keys for normal tests; official dummy keys only for isolated testing. Add the variables and secrets below in the Preview environment. Do not use a test key in production.
6. Redeploy dashboard. Open the branch preview from Cloudflare's Deployments screen, then add /admin. Choose First-time administrator setup, enter the setup code, a username such as niomi and a unique password-manager-generated password of at least 20 characters. Complete the security check, create the account, then sign in. Remove ADMIN_SETUP_TOKEN from Preview and redeploy after account creation. Verify the dashboard shows zero orders. Submit a fictitious kit request via the preview public site and open the private link from the confirmation screen.

| Variable/binding | Preview value |
|---|---|
| DB | oss-orders-preview D1 database |
| ARTWORK | oss-artwork-preview private R2 bucket, optional |
| ORDER_SYSTEM_ENABLED | true (enable only after all required setup) |
| ADMIN_AUTH_PEPPER | independent random 64-character lowercase hex string (encrypted secret; retain securely) |
| ADMIN_SETUP_TOKEN | different random 64-character lowercase hex string (temporary encrypted secret; remove after first account) |
| TURNSTILE_SITE_KEY | preview widget site key |
| TURNSTILE_SECRET | preview widget secret (encrypted secret) |
| TURNSTILE_TEST_MODE | unset/false (true only for official dummy keys in isolated test) |
| FORM_NOTIFICATIONS | false (do not send test orders to the owner) |
| PUBLIC_ORDER_ORIGIN | exact preview origin, e.g. https://dashboard.offstreetsonsports.pages.dev, only if different from dashboard origin |

Do not commit secrets, customer data, database exports or real artwork to this public repository.

## Production launch checklist
- Review the GitHub Actions build and API tests. These are SQLite and mocked service tests, not deployed Cloudflare integration tests.
- Test both types of website form, repeated submission, failed validation, order list and search, manual creation, payment gate, statuses, messages, files, private notes, invalid tokens and link replacement. Test at mobile widths.
- Create a distinct production D1 database and (if desired) private R2 bucket, and apply all four migrations.
- Add admin.offstreetsonsports.com as a Pages custom domain (with appropriate DNS). The administrator signs in using the built-in login. Every admin API request checks an unexpired server-side session. The public website and /order/* must remain accessible without administrator login. The host-only session cookie is not shared between the admin subdomain and main site.
- Configure production bindings, separate production authentication secrets, real Turnstile keys for both public and admin hostnames, and PUBLIC_ORDER_ORIGIN=https://offstreetsonsports.com. Do not enable TURNSTILE_TEST_MODE.
- Confirm Formspree accepts server-side submissions from Pages Functions and that notification emails arrive with the reference. Set FORM_NOTIFICATIONS=true for production. The DB is the source of truth: an email failure does not discard a saved order; the dashboard marks notification failures. Check dashboard regularly and keep existing email workflow available until confirmed. The old direct Formspree path remains available when the feature is explicitly disabled on the production site; do not disable it casually after launch, as email-only enquiries will not be recorded in D1.
- Review privacy notice, data retention, request handling, backup/export process for D1 and R2, and authentication policies before collecting customer information. Set up WAF/rate limits and usage alerts, particularly for uploads. Validate uploaded documents with appropriate malware scanning before wider rollout.
- Merge only after approval, then deploy with the production settings and test a controlled enquiry. Confirm customer access does not require login. Keep rollback plan; do not delete stored orders if reverting website code.

## Local and automated tests
Node 22: `npm ci && npm run build && node --test tests/order-api.test.mjs`
The automated test uses in-memory SQLite, a D1 adapter, real password hashing and session checks, and mocked Turnstile/R2. No live customer data or credentials. For integration testing run a Pages preview with the real bindings, or use Wrangler Pages dev with isolated local bindings and test credentials. The plain Vite dev server does not serve Pages Functions.

## Current limits and next stages
- Customer link secret is generated randomly, sent in the URL fragment and stored only as a hash in D1. It is a bearer credential: anyone with the complete link has customer access. Share privately; replacing it revokes the old link. No automatic customer email or account recovery yet.
- Original form responses are kept intact. Customers request amendments in the message thread; Niomi confirms changes manually. No formal design approval button, balance reconciliation, invoices or online payment yet.
- Messages are in the order portal; users must check back or receive a manual notification. Add unread indicators and opt-in email alerts next.
- Files are shared with the customer and owner; private internal notes are separate. No malware scanning, file removal or retention automation yet. Do not use this as a public upload service without further review.
- Backups, export, deletion, retention schedules, production monitoring and end-to-end deployment tests are operational launch tasks, not provided automatically by this branch.

## Quote, artwork and attention queue (second iteration)

- The original website estimate is preserved exactly as submitted, labelled indicative. The actual quote is a separate, private draft until Niomi clicks **Publish actual quote**. Only the published amount is visible to the customer. The customer can accept a specific published revision using the private order link. Changing the draft does not change the published price. Publishing a different price creates a new revision and clears acceptance. Old revisions and acceptances appear in the order activity history. This is a recorded acknowledgement, not online payment or formal legal signature; verify business terms before rollout. Deposit can still be recorded independently.
- Record additional payments as the cumulative total excluding the design deposit; the dashboard shows total paid and outstanding balance (or overpayment) against the latest published quote. This is manual bookkeeping, not a payment processor or accounting ledger.
- Both website enquiry forms offer optional file selection when ARTWORK is bound. The enquiry is saved to D1 first, then selected files are uploaded to private R2. A failed file does not discard the order; the confirmation screen lists failures and offers retry, or the customer can use the private link later. Uploads have stable retry identifiers. Formspree notifications are sent after the initial save, so may arrive before the artwork finishes uploading; the dashboard is the source of truth. File type/size checks are not malware scanning.
- The dashboard has a private next-action field, follow-up date, due/overdue follow-up filter, deadlines within seven days (including overdue), and unread customer activity for messages, artwork and quote acceptances. Use Mark activity read after reviewing the order. Dates are calendar dates evaluated in UTC. No background reminders or automatic notifications yet.
- Apply 0003 **once** to an existing preview DB that already has 0001 and 0002; do not recreate the database or rerun applied ALTER TABLE statements. For a new DB, apply all three in order. Ensure the latest migration version includes the quote history triggers.
- Additional preview tests: upload files from both form types, test mixed valid/invalid selections and a storage failure with retry, confirm original estimate is unchanged, save a private quote, publish it, accept as the customer, revise it and reject an old acceptance, record additional payments, set a past follow-up date and upcoming deadline, and check unread counters. Verify the latest GitHub Actions run, then perform these browser/Cloudflare integration tests before production.

## Built-in administrator login (replaces Zero Trust)

There is one administrator account in this first version. There is no public registration, staff permission system, email password recovery or MFA yet. Customers continue using their private order links without an account.

Generate independent secrets on your local machine using Node.js:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Run twice. Keep the values in a password manager. Never paste them into chat, GitHub, source code, a public screenshot or a plain-text environment variable. Use encrypted Pages Preview secrets. Set TURNSTILE_SECRET to the secret for the preview widget already created; set ORDER_SYSTEM_ENABLED=true only when the database and keys are configured. Leave FORM_NOTIFICATIONS=false. No need to recreate the existing DB or repeat migrations 0001–0003.

The setup code creates exactly one account, with a database-enforced single-account bootstrap condition. It cannot create another account after the first. Remove the setup secret after success. Login uses salted PBKDF2-HMAC-SHA256 with 100,000 iterations (Workers WebCrypto ceiling) and a separate 256-bit HMAC pepper. This is below OWASP's general PBKDF2 work-factor recommendation, so insist on a password-manager-generated random password of at least 20 characters, keep the pepper separate and verify deployed performance. Free Workers CPU limits may affect sign-in/password changes; do not weaken security to make them pass. Test actual preview, including setup, sign-in and password change. Sessions expire after eight hours, are stored as hashes in D1 and use Secure, HttpOnly, SameSite=Strict host-only cookies. POST/PATCH requests are subject to same-origin checks. Password changes revoke all existing sessions. Sign-out revokes the current session. Turnstile and database-backed attempt limits protect sign-in and setup; authentication audit events record outcomes, not passwords or raw session tokens. Review audit retention before production.

If the password is lost, contact the developer. Recovery currently requires deliberate maintenance by a trusted Cloudflare account administrator; do not delete any order tables or reset the database. Document a secure recovery procedure and test it before production.

Check setup is disabled after first user, invalid credentials fail, logout revokes the cookie, password change revokes all sessions, and admin API rejects requests without valid session. Check customers can still access orders with their private links without logging in. Before production review password policy, MFA options, rate limiting and deployed CPU limits. Keep preview and production secrets/databases separate.
