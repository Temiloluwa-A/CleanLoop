# CleanLoop

CleanLoop is a mobile-first waste-management app concept for Lagos
communities. Its first working loop is to capture a waste photo, receive an
AI-generated breakdown, and review practical next steps.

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
- Recent scan history for the signed-in user.
- SQL migration for the scan tables, row-level read policies, and private photo
  bucket upload/read policies.

The app's first scan flow is implemented in code, but still needs to be
connected to the Supabase project, the migration applied, and the Edge Function
deployed before it can be tested end to end.

Nearest-provider discovery is also a required product feature, but is not
implemented yet. Current AI action suggestions are informational only; they
do not link users to real local services.

## Next priorities

1. Re-run the Gemini prompt-quality spike after the provider's temporary
   high-demand errors. The latest run produced 17 usable responses from 19
   photos; the gate requires 18/19. Some volume estimates also need human
   review before relying on them.
2. Apply the migration, configure the Gemini Edge Function secret, deploy the
   function, and verify a real photo scan.
3. Build nearest-provider discovery for collectors / PSPs, recyclers, and
   drop-off or disposal sites.
4. Implement one real follow-up action. Pickup pools, street scores, points,
   rewards, and maps remain out of scope until the scan and provider flows work.
5. Refine the interface and prepare the demo.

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
2. In Supabase Auth settings, enable email/password sign-in. Email confirmation
   may need to be disabled for a quick demo, or users must confirm their email
   before signing in.
3. Add `GEMINI_API_KEY` as an Edge Function secret in the Supabase dashboard.
   Optionally add `GEMINI_MODEL=gemini-3.5-flash-lite`.
4. Deploy the function from the project root using the Supabase CLI:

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

## Nearest-provider feature requirements

The provider finder should support household, street, community, or area-level
needs and include:

- Waste collectors / PSPs that offer household or pooled street pickup.
- Recyclers that accept specific materials.
- Drop-off or disposal sites.
- Opt-in device location plus a manual area/community fallback.
- Relevant service coverage, accepted waste/materials, distance, contact or
  booking method, and price/minimum pickup only where verified.

Provider details must come from a maintained, attributable directory. Do not
invent providers, locations, coverage, or prices. The current database has no
provider or service-area tables, and the client does not collect location yet.

## Gemini prompt spike

Before relying on the analysis in the app, test the shared production prompt
against real waste photos. The latest run tested 19 photos: 17 passed the
production-compatible checks, while two hit Gemini HTTP 503 high-demand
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
