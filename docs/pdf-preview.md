# PDF attachments and email preview

Contact and candidate campaigns open a shared review screen before queueing. Select a recipient to see the personalised subject, sender, reply address and HTML body. Desktop and mobile widths are available. A questionnaire URL is represented by a labelled placeholder because its individual invitation is created only during dispatch.

Attach up to three PDFs, with a maximum of 5 MB per file and 10 MB combined. Uploaded PDFs can be reused by their owner. The upload endpoint requires an authenticated outreach profile, validates PDF content, and stores unique immutable files in a private `outreach-pdfs` bucket. The bucket is created through the Storage API on the first valid upload. Metadata has owner-only SELECT access; browsers cannot edit it directly.

Type `SEND <recipient count>` after reviewing the email and attachments. Upload or preview failures prevent queueing. The existing two-minute cancellation window and recipient protection checks still apply. Candidate campaigns retain their 500-recipient batch limit.

Use **Send test to myself** to receive the selected preview and PDFs at the authenticated account's email address. The destination is resolved by the server and cannot be overridden. Tests use the same sender and content as the preview, prefixed with `[TEST]` in the subject. They do not create a campaign, mark a contact as emailed, or create live questionnaire invitations. A server-only audit, request IDs and provider idempotency header prevent automatic duplicate dispatch after a lost response. Tests are limited to 30 per hour per user. Apply `sql/outreach_test_emails.sql` before deploying the test-enabled media endpoint.

The queue takes the current template and an owner-validated attachment manifest. A template edited after preview must be reviewed again. The worker verifies each selected PDF against its saved SHA-256 and sends the bytes as Brevo attachments. A missing or changed file fails the item before provider dispatch. The queued file selection does not depend on an open browser or an expiring link.

## Deployment

1. Apply `sql/outreach_pdf_preview.sql`.
2. Deploy `outreach-media` with `verify_jwt=true` and all its relative dependencies.
3. Deploy `mailshot-worker` with its existing `verify_jwt=false` setting; it authenticates with the worker secret.
4. Publish the frontend assets. Both edge functions require the shared modules under `supabase/functions/_shared`.

Existing campaigns without attachments remain compatible. Do not delete uploaded files that queued campaigns depend on.

## Validation

Run `node --test tests/outreach-pdf-preview.test.mjs tests/outreach-bulk-compose.test.cjs tests/outreach-sender.test.cjs tests/outreach-safety.test.cjs tests/protected-outreach.test.mjs tests/delivery-health.test.mjs`.

`tests/outreach-pdf-preview.integration.sql` checks the live schema in a transaction that always rolls back. Its synthetic queue entries are never visible to the worker.

`tests/eshot-review.browser.cjs` exercises the review interface with mocked APIs and no real email delivery. It requires Playwright and an installed browser; optional `PLAYWRIGHT_MODULE` and `PLAYWRIGHT_BROWSER` environment variables select their paths. Live recipient delivery is not part of these tests.
