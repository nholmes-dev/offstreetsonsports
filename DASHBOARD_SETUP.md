# Off Streets On Sports — dashboard preview

## Scope
This branch adds D1-backed website submissions, manual enquiries, a protected owner dashboard, workflow stages, quote/deposit tracking, dates, courier/tracking, private notes, secure customer links, two-way order messages and optional private artwork storage. Facebook reviews and the public website design are unchanged.

The dashboard is at /admin; the customer portal is /order/:reference#secret. The production admin subdomain is supported by the router but is NOT configured automatically. Customer amendments are requests in the message thread, not edits to the original submitted specification. Messages and status changes do not send email automatically. No payments are collected by the application.

## Preview configuration (do not enable on production yet)
Use Cloudflare Workers & Pages, select the existing Pages project, and configure **Preview** only. Keep production separate. Do not enter genuine customer data in preview. Preview settings may apply to other preview branches too.

1. Create a D1 database named oss-orders-preview. Apply all SQL migrations in numerical order (0001, 0002, 0003). In a local checkout of this branch, authenticated to the correct Cloudflare account, run:
   `npx wrangler d1 execute oss-orders-preview --remote --file=migrations/0001_orders.sql`
   `npx wrangler d1 execute oss-orders-preview --remote --file=migrations/0002_order_history.sql`
   `npx wrangler d1 execute oss-orders-preview --remote --file=migrations/0003_quotes_and_actions.sql`
   Verify the database name/account before running the commands. Alternatively execute the migration SQL from the D1 console if supported.
2. In the Pages project's Settings > Bindings, add D1 binding **DB** pointing to oss-orders-preview.
3. Optional: create a private R2 bucket oss-artwork-preview (no public URL or public access). Bind it as **ARTWORK**. R2 may require billing setup even when usage is within the free allowance. If omitted, uploads are disabled. The API permits PNG, JPEG and PDF only, at most 5 MB each and 10 files per order; files are downloaded as attachments, not executed or rendered in the portal. File-signature checks are not malware scanning.
4. In Cloudflare Zero Trust, create an Access self-hosted application protecting the preview host. Easiest during testing: protect the whole preview host, with an Allow policy restricted to the exact owner/developer email addresses. Configure email one-time PIN or another identity provider. The public order portal will also require this preview login until production; that is intentional. Copy the application Audience (AUD) tag. The backend validates the signed Access JWT, audience, issuer, expiry and allowlisted email, so a route not covered by Access cannot bypass API authentication.
5. Create a Turnstile widget for the preview hostname. Use real keys for normal tests; official dummy keys only for isolated testing. Add the variables and secrets below in the Preview environment. Do not use a test key in production.
6. Redeploy dashboard. Open the branch preview from Cloudflare's Deployments screen, then add /admin. Sign in via Access and verify the dashboard shows zero orders. Submit a fictitious kit request via the preview public site and open the private link from the confirmation screen.

| Variable/binding | Preview value |
|---|---|
| DB | oss-orders-preview D1 database |
| ARTWORK | oss-artwork-preview private R2 bucket, optional |
| ORDER_SYSTEM_ENABLED | true (enable only after all required setup) |
| ACCESS_TEAM_DOMAIN | your-team.cloudflareaccess.com (no https://) |
| ACCESS_AUD | audience tag from the preview Access application |
| ADMIN_EMAILS | exact permitted owner/developer emails, comma-separated |
| TURNSTILE_SITE_KEY | preview widget site key |
| TURNSTILE_SECRET | preview widget secret (encrypted secret) |
| TURNSTILE_TEST_MODE | unset/false (true only for official dummy keys in isolated test) |
| FORM_NOTIFICATIONS | false (do not send test orders to the owner) |
| PUBLIC_ORDER_ORIGIN | exact preview origin, e.g. https://dashboard.offstreetsonsports.pages.dev, only if different from dashboard origin |

Do not commit secrets, customer data, database exports or real artwork to this public repository.

## Production launch checklist
- Review the GitHub Actions build and API tests. These are SQLite and mocked service tests, not deployed Cloudflare integration tests.
- Test both types of website form, repeated submission, failed validation, order list and search, manual creation, payment gate, statuses, messages, files, private notes, invalid tokens and link replacement. Test at mobile widths.
- Create a distinct production D1 database and (if desired) private R2 bucket, and apply all three migrations.
- Add admin.offstreetsonsports.com as a Pages custom domain (with appropriate DNS). Create an Access application covering the entire admin subdomain; optionally protect /admin and /api/admin/* on other hosts using an appropriate policy. Backend validates the configured audience even if an alternate host isn't protected. The public website and /order/* must remain accessible without Access on production.
- Configure production bindings, exact permitted admin email addresses, production Access audience/team domain, real Turnstile keys for public site hostnames, and PUBLIC_ORDER_ORIGIN=https://offstreetsonsports.com. Do not enable TURNSTILE_TEST_MODE.
- Confirm Formspree accepts server-side submissions from Pages Functions and that notification emails arrive with the reference. Set FORM_NOTIFICATIONS=true for production. The DB is the source of truth: an email failure does not discard a saved order; the dashboard marks notification failures. Check dashboard regularly and keep existing email workflow available until confirmed. The old direct Formspree path remains available when the feature is explicitly disabled on the production site; do not disable it casually after launch, as email-only enquiries will not be recorded in D1.
- Review privacy notice, data retention, request handling, backup/export process for D1 and R2, and Access policies before collecting customer information. Set up WAF/rate limits and usage alerts, particularly for uploads. Validate uploaded documents with appropriate malware scanning before wider rollout.
- Merge only after approval, then deploy with the production settings and test a controlled enquiry. Confirm customer access does not require login. Keep rollback plan; do not delete stored orders if reverting website code.

## Local and automated tests
Node 22: `npm ci && npm run build && node --test tests/order-api.test.mjs`
The automated test uses in-memory SQLite, a D1 adapter, a signed test JWT and mocked Turnstile/R2. No live customer data or credentials. For integration testing run a Pages preview with the real bindings, or use Wrangler Pages dev with isolated local bindings and test credentials. The plain Vite dev server does not serve Pages Functions.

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
