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

## Next priorities

1. Connect the local client to the Supabase project and configure the Gemini
   Edge Function secret.
2. Apply the migration, deploy the function, and verify a real photo scan.
3. Implement one real follow-up action. Pickup pools, street scores, points,
   rewards, and maps remain out of scope until the scan loop works.
4. Refine the interface and prepare the demo.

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
   Optionally add `GEMINI_MODEL=gemini-2.5-flash`.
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
