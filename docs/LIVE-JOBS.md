# Live jobs
URL: https://urgent-nursing-outreach.vercel.app/live-jobs.html

Use the Live jobs link in Outreach. The page shares the existing Supabase login.
Only active staff with an outreach profile can read the jobs. Consultants can claim
jobs, add working notes and mark progress. Claims are serialized in the database.
An administrator can work another consultant's claimed job.

My alerts contains comma-separated matching rules. Within one rule all populated
fields must match; any active rule can qualify. Minimum rate is hourly and requires
a known hourly rate. New profiles start with email alerts off; the consultant chooses
instant, daily digest, or off. Closing the browser does not stop server alerts.
The board refreshes every 30 seconds while visible and reads all imports from the
last 90 days in pages of 500.

## Inbound connection
Automatic mailbox ingestion has NOT been verified. No inbox or forwarding rule was
configured in this change. The job-email example was not available to this task.
The new page keeps email import disabled until the receiving mailbox, source email
and permission to use the existing Anthropic parser have been confirmed. Existing records have been preserved; they are not independently verified
live vacancies. The feed screen says Imported rather than implying a portal is connected.

The existing vms-ingest endpoint accepts authenticated staff paste requests and the
existing authenticated webhook. Keep webhook secrets on the server. Never commit
a webhook URL with a secret, mailbox credentials or collector tokens.
Portal changes/cancellations are not automatically reconciled; staff must update status.

## Deployment
1. Apply sql/live-jobs-access.sql via a Supabase migration on the existing project.
2. vms-alerts is deployed. vms-ingest changes are prepared but NOT deployed:
   automatic approval review requires confirmation of Anthropic processing and the
   source mailbox. Do not enable the page importer or deploy vms-ingest until resolved.
3. Publish the frontend from GitHub main, preserving the existing Vercel deployment.
4. Redirect the old vms-board function to the Vercel Live jobs page.
5. Keep the existing daily digest/expiry schedules; run vms-alert-sweep every 2 minutes.

Instant matching starts during ingestion, with the scheduled sweep as a safety net.
Unique job/consultant pairs and atomic delivery claims prevent overlapping workers
from sending the same pending notification. Confirmed delivery failures retry up
to five attempts with a five-minute backoff. An uncertain delivery or a worker
interrupted after claiming is held for operator review, not automatically resent.

Check vms_alerts for failed (attempts >= 5), uncertain or processing rows older than
15 minutes. Review Brevo before requeueing any uncertain/processing row.
Existing sources without a working inbox route remain unconnected.

## Verification
node tests/live-jobs.test.cjs
deno check supabase/functions/vms-alerts/index.ts supabase/functions/vms-ingest/index.ts

Behaviour checks cover URL safety, missing titles, rule deletion, API pagination,
unsaved edits, rejected claims and job matching. Database access/claim checks must
also run with staff and non-staff JWT claims. All 20 behaviour checks and Deno type checks passed in GitHub Actions. Database
checks verified staff access, isolation of non-staff users, prevention of conflicting
claims, and blocked self-elevation. Tests rolled back without retaining data.
Browser testing requires a working computer session; it was unavailable during this change.
