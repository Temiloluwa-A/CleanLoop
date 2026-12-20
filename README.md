# CleanLoop

CleanLoop helps people identify visible waste, share a readable location with
their community, and find nearby waste-service options. It is designed for
households and communities in Nigeria.

## What is in the app

- Email and password sign-up and sign-in with Supabase Auth.
- Photo capture or upload, image validation, compression, and private Supabase
  Storage. Existing images can be analyzed, but a community report requires a
  new live camera capture.
- Gemini photo analysis through the `analyze-photo` Supabase Edge Function.
  Results include visible materials, an approximate volume, confidence,
  possible hazards, safety notes, and suggested next steps.
- A community report board. A report includes a Nigerian state, a location name
  entered by the user, and the analysis summary. Users can filter reports by
  state and area; the report owner can mark a report as handled. The board
  shows when a report was submitted, but never displays its private photo.
- Fresh-report checks: the report form only accepts scans captured through the
  in-app camera, and the database rejects scans older than 24 hours. This helps
  discourage stale reports but is not forensic proof of when waste was present.
- Optional GPS pins for reports. The user must still enter a readable street,
  area, or landmark. The label is shown in the report; when GPS is attached,
  the precise pin is available through the report's map link to signed-in users.
  The original photo remains private.
- Google Maps searches for collection, recycling, and disposal services.
  These are external listings, not CleanLoop-verified providers.
- Scan history for the signed-in user and a public recycling-plant contact
  listed for Osogbo. Call the business to confirm household drop-off or pickup.

## Project status and demo checks

The photo-analysis function is deployed, and the photo scan has been tested
against the live Supabase project. Before recording a demo, verify the full
community-report flow in that project:

1. Sign in, choose **Take a fresh photo**, allow camera access, capture the
   waste, and analyze it.
2. Submit a report with a recognizable location name and state. Attach a GPS
   pin only if it is appropriate to share the precise map location.
3. Confirm the report appears on the board with the readable location label and
   server-recorded submission time. Confirm the photo itself is not displayed.
4. Open its map link and nearby-service search.
5. Mark your report as handled and confirm its status changes.
6. Check the same flow on a phone-sized screen and confirm sign-in, scan, and
   report controls remain usable.

There is no in-app waste pickup dispatch or verified nationwide provider
directory yet. Maps opens an external search so users can contact providers
directly.

## Technology

- React, Vite, and JavaScript.
- Supabase Auth, Postgres, private Storage, and Edge Functions.
- Gemini, called only from the Edge Function.

## Run locally

Requirements: Node.js and npm.

```sh
npm install
npm run dev
```

Create a project-root `.env` with the Supabase project URL and publishable key:

```dotenv
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-key
```

The project exposes these two values to the browser. Never expose
`SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, or `GEMINI_API_KEY` through
a `VITE_` variable or client-side code. The `.env` file is Git-ignored. Restart
Vite after changing it.

## Supabase setup and deployment

For a new project, run these SQL files in order in the Supabase SQL Editor:

1. `supabase/migrations/20261218140000_initial_scan_schema.sql`
2. `supabase/migrations/20261219193000_community_waste_reports.sql`
3. `supabase/migrations/20261219224000_grant_authenticated_scan_reads.sql`
4. `supabase/migrations/20261220102500_grant_edge_function_scan_access.sql`
5. `supabase/migrations/20261220125700_require_recent_report_scans.sql`

The migrations create the scan and report tables, private photo bucket and
policies, and the required table permissions. Do not rerun them if they have
already been applied successfully.

In Supabase Auth settings, enable email/password sign-in. If email confirmation
is enabled, users must confirm their address before signing in.

Add `GEMINI_API_KEY` as an Edge Function secret in the same Supabase project.
Optionally set `GEMINI_MODEL` to select a supported Gemini model. Then deploy
from the project root:

```sh
npx supabase login
npx supabase link --project-ref your-project-ref
npx supabase functions deploy analyze-photo
```

The function entrypoint is
`supabase/functions/analyze-photo/index.ts`; its implementation is in
`index.js`. Supabase supplies the function's project URL and service-role
environment values. Do not copy service-role credentials into the browser.

## Analysis limits

The analysis is a visual estimate, not an on-site inspection. Confirm the
materials, volume, and hazards before making safety or collection decisions.
The latest prompt spike returned usable responses for 16 of 19 photos; three
requests failed with Gemini HTTP 503 availability errors. This measures
response availability, not analysis accuracy.

## Quality checks

```sh
npm run lint
npm run build
```
