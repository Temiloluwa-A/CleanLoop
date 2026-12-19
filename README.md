# CleanLoop

CleanLoop is a mobile-first waste response app for communities across Nigeria.
It helps residents understand a waste pile, share its location with their
community, and find a path to collection, recycling, or disposal services.

## Current implementation

- React/Vite client in plain JavaScript.
- Supabase email/password sign-up and sign-in.
- Photo capture or file selection, type/size checks, and client-side JPEG
  compression before private Storage upload.
- `analyze-photo` Supabase Edge Function: verifies the signed-in user, checks
  ownership of the uploaded image, requests structured Gemini analysis,
  validates the response, and saves the photo and analysis.
- Analysis view for materials, estimated rice-bag volume, confidence, possible
  hazards, safety notes, and suggested actions.
- Location-tagged waste reports that appear on a shared community board;
  reports include a Nigerian state/territory and locality, can be filtered by
  state, and report owners can mark a pile as handled. Original photos remain
  private.
- Location-based Google Maps searches for collection, recycling, or disposal,
  plus an Osogbo recycling-plant contact with a direct call link.
- Recent scan history for the signed-in user.
- SQL migration for the scan tables, row-level read policies, and private photo
  bucket upload/read policies.
- SQL migration for shared waste reports, ownership rules, and report status.

The photo-analysis, reporting, community-board, and service-search flows are
implemented in code. Apply both database migrations and deploy the Edge
Function to run the complete flow against Supabase.

## Next priorities

1. Apply both migrations, configure the Gemini Edge Function secret, deploy
   the function, and run a complete photo-to-community-report demo.
2. Verify service contacts and collection/drop-off terms with providers; test
   the location and report flows with residents in the pilot area.
3. Validate AI estimates against real photos and human review. The latest
   spike yielded 16 usable responses from 19 photos; three ended in Gemini
   HTTP 503 high-demand errors after retry.
4. Use pilot feedback and reports to improve provider coverage and coordinate
   the next community-level response.

## Technology

- React and Vite, using plain JavaScript (no TypeScript).
- Supabase Auth, Postgres, Storage, and Edge Functions.
- Gemini called only by the Edge Function. Gemini and Supabase secret/service
  keys must never be exposed in browser code.

## Local setup

Requirements: Node.js and npm.

Install dependencies and start the client:

```sh
npm install
npm run dev
```

The client reads `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` from the
project-root `.env` (the same names used by the Supabase project settings).
These two values are intentionally exposed to the browser as the project URL
and publishable key are designed for client use:

```dotenv
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-key
```

Vite explicitly exposes only those two `SUPABASE_` variables plus `VITE_`
variables. **Never** add `SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, or
`GEMINI_API_KEY` to a `VITE_` variable. The project-root `.env` is Git-ignored.
Restart Vite after changing it.

## Supabase setup and deployment

1. In the Supabase SQL Editor, run
   `supabase/migrations/20261218140000_initial_scan_schema.sql`.
2. Then run `supabase/migrations/20261219193000_community_waste_reports.sql`.
3. In Supabase Auth settings, enable email/password sign-in. Email confirmation
   may need to be disabled for a quick demo, or users must confirm their email
   before signing in.
4. Add `GEMINI_API_KEY` as an Edge Function secret in the Supabase dashboard.
   Optionally add `GEMINI_MODEL=gemini-3.5-flash-lite`.
5. Deploy the function from the project root using the Supabase CLI:

   ```sh
   npx supabase login
   npx supabase link --project-ref your-project-ref
   npx supabase functions deploy analyze-photo
   ```

The Supabase platform provides the function's `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` environment values. Do not copy the service-role
key into the client or share it in chat.

## Analysis contract

`POST analyze-photo` receives `{ "photoPath": "<user-id>/<file>.jpg" }` from
the signed-in client. It downloads the private image, asks Gemini for a
structured assessment, validates the response, saves it, and returns the
analysis. The client compresses photos to JPEG (maximum dimension 1600 px,
quality 0.7); uploads are limited to JPEG, PNG, or WebP and 10 MB.

The AI estimates visible waste only. Its composition, volume, and hazard
assessment are not a substitute for an on-site check.

## Community reporting

After analyzing a photo, a signed-in user can attach GPS coordinates or enter a
street, area, or community and submit a report. The shared board shows the
state, location, AI summary, possible hazards, and open/handled status.
Reports are visible to signed-in users and can be filtered by state and area;
the photo stays private. A report owner can mark their report handled, and
readers can open its map location or search for a nearby collection service.

## Finding a waste service

The app accepts a manual town/area or opt-in device location anywhere in
Nigeria, then opens a Google Maps search for collection, recycling, or disposal.
This provides an immediate location-based service-search path without
pretending CleanLoop already operates a nationwide provider directory.

When a user enters Osogbo, the app also shows a public recycling-plant contact:

- Dipson Plastics and Recycling Plant Limited, Kilometer 2, Ring Road, West
  Bypass, Osogbo, Osun State; +234 803 366 5913.
- Source: [Dipson's company website](https://dipsonplastics.com.ng/).
- The website identifies a plastics and recycling plant, but does not confirm
  public household-waste intake, drop-off, or collection. Call first; the
  contact is not presented as a verified CleanLoop partner.

For a verified service directory, each listing still needs an attributable
source and confirmation of service area, accepted materials, contact method,
and last-checked date. Do not invent provider details or imply national
coverage from a Maps search.

## Gemini prompt spike

Before relying on the analysis in the app, test the shared production prompt
against real waste photos. The latest run tested 19 photos: 16 passed the
production-compatible checks, while three hit Gemini HTTP 503 high-demand
errors after retrying. This is below the 90% gate (18/19). The spike calls
Gemini directly from Node.js; a key stored only in Supabase Dashboard secrets
is not available to this local script.

1. Add your Gemini key as `GEMINI_API_KEY` in the ignored project-root `.env`
   for this local test only. Do not use a `VITE_` prefix. The deployed Edge
   Function still needs its own `GEMINI_API_KEY` secret in Supabase.
2. Put around 20 JPEG, PNG, or WebP waste photos in the local
   `spike-photos/` folder. Keep the images private and do not commit them.
   Images over 8 MB are skipped.
3. Run from the project root:

   ```sh
   npm run ai:spike -- ./spike-photos
   ```

The pass threshold is at least 90% usable responses (18 of 20 if exactly 20
photos are tested). Full output is written to the ignored `spike-results.json`.
The Node script and deployed Edge Function import the same prompt from
`supabase/functions/analyze-photo/prompt.js`, so prompt edits stay in sync.
