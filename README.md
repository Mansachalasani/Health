# HealthBridge AI · Expo web

This branch updates the Expo Router app from `Mansachalasani/Health` at `2be94c3`. The screens under `app/`, shared components, AuthContext and Supabase client are the application. A Python process serves the exported web bundle and provides a same-origin endpoint for record review. It has no independent account store or patient database.

**Evaluation only. Use synthetic data.** Never use the assistant to diagnose, prescribe or triage. Contact emergency services directly in an emergency. No clinical validation, compliance determination or production sign-off has been made.

## Run the web application

Use Node 22 or 24, Python 3.12, and an x86-64 CPU with AVX2. Allow about 800 MiB for model downloads and several GiB of free memory. The frontend and API must be on the same origin.

1. Start with a fresh Supabase project. Apply the SQL files in `supabase/migrations/` once in ascending filename order using the SQL editor. These files assume Supabase Auth, Storage and the extensions schema. The initial migration creates the private prescription bucket and policies. Do not run the historical root SQL file or deploy the legacy Edge Functions. They use a different schema and authentication model.
2. Set the Supabase Auth site URL to the actual web origin, such as `http://localhost:3000`. Enable email confirmation. Copy `.env.example` to `.env` and fill in the project URL and **publishable** key. Never put a database password, secret or service-role key in Expo variables. Rebuild when the URL or key changes.
3. From the repository root on Linux, run

```sh
npm ci
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python setup_models.py
npx tsc --noEmit
npx expo export --platform web
python web.py
```

Visit `http://localhost:3000`. The server defaults to loopback. Use `PORT` and `HB_HOST` for a private preview. Only expose it behind trusted access controls and HTTPS. Expo's development server alone does not provide the chat endpoint.

## Accounts and access

Use **Get Started** to create a patient, doctor or healthcare organization account. Confirm the email before signing in. Hosted Supabase email delivery depends on provider restrictions and quotas. Registration uses an isolated client so staff can register a member without replacing their own session. Public registration cannot create an application administrator. An authorized operator must provision that role separately. Role metadata is used only during creation, not as authorization for later API calls.

Patients manage organization consent from Profile. A clinic doctor can see patients who share their clinic. Removing access blocks subsequent chart and chat queries. This is organization-wide consent, not individual doctor assignment. Doctors registered independently get a personal organization. Organization administrators can assign doctors. Application administrators have broad read access to profiles and visits and can manage organizations and account status. Chats remain scoped to their author and the current patient. Do not use this access model for real patient records without a privacy review.

## Data flow

```mermaid
flowchart LR
  W[Expo web] --> A[Supabase Auth]
  W -->|User JWT| D[PostgREST + row security]
  W -->|Private objects| B[Supabase Storage]
  W -->|User JWT and question| C[POST /api/chat]
  C -->|Same user JWT| D
  D --> P[(PostgreSQL + pgvector)]
  C --> M[MiniLM embeddings]
  C --> L[Qwen2.5 Instruct]
  W -->|Offline new visit| Q[IndexedDB queue]
  Q -->|Reconnect under original account| D
```

- Auth inserts create `user_roles` and role-specific profiles. `org_user_mapping` links users and organizations. Visits reference patient and doctor profile IDs. Prescriptions reference patient IDs and private object paths. Chats store the author, patient, session, turn, time, source IDs and model metrics.
- Offline capture applies to new patient and clinician entries from an already loaded form. A random UUID makes retries idempotent. IndexedDB stores AES-GCM ciphertext and a non-exportable browser key. This protects against casual inspection, not a compromised browser or same-origin script. No offline login or whole-chart caching. Edits require a connection.
- The backend checks the caller's role and chart access before retrieval. It ignores client-supplied chart text. Urgent terms, medication/diagnosis requests and selected scope-override patterns take separate routes. Keyword checks are incomplete.
- On chat, up to 20 unindexed visits for that patient are embedded with quantized MiniLM-L6-v2. Mean-pooled, normalized 384-dimensional vectors are stored in PostgreSQL. The update trigger invalidates changed vectors. The conditional indexing RPC checks the modification time. Large backlogs may take multiple queries.
- The query uses up to two prior user turns from the same conversation for short inputs. Cosine retrieval returns four candidates. A 0.2 threshold and a latest-visit rule select up to three sources. Relevant profile fields can be included on request. The display separates quoted chart content from the generated question. Similarity is not medical confidence.
- Qwen2.5-0.5B-Instruct runs locally via ONNX Runtime. When asked what to ask a clinician, it generates a short discussion question, with a constrained choice fallback if the candidate fails validation. If inference fails, only retrieved information is shown. Single-field questions use dated chart values directly. For synthetic demos only, setting both HB_SYNTHETIC_OPENROUTER=1 and OPENROUTER_API_KEY in the server environment enables openrouter/free via OpenRouter for conversational replies when patients or doctors toggle OpenRouter Free on. The demo key has a 30-day expiry and zero spending limit. There is no paid fallback. This sends the question, recent dialogue from up to eight messages and symptom labels to external providers. With the switch off, local Qwen handles open questions alongside local symptom, temperature and OTC guidance. Both portals use the same session memory. Never enable with real patient data. Leave unset for local processing. Model weights come from Hugging Face and are checksum verified. Requests and results are stored in Supabase. Use only synthetic records.
- Chat writes both turns in one PostgREST batch. The AI row includes latency, retrieval scores, source links, route and generation method. A user with direct write access to their own chat rows can alter history. These records are not a tamper-proof audit log.

## Verification and release limits

See [web acceptance checks](tests/README.md). TypeScript checks cover the web app. The older Deno functions, iOS and Android builds are outside this web release. A fresh schema does not recover paused-project data. The repository history may contain old configuration and demo credentials. Rotate any that were ever valid.

## Render evaluation deployment

The render.yaml Blueprint targets the healthbridge-web-render branch on the free Python service. Configure the two Expo public Supabase variables and supply the dedicated zero-limit OpenRouter key through Render secrets. Keep HB_DEMO_PASSWORD private. The generated password protects the web interface and chat API. Supabase has separate authentication and row-level security. Re-enable email verification, rotate demo credentials and review access before wider testing. Never use real patient records here.

The free service keeps MiniLM and pgvector retrieval, disables the large local Qwen model and uses guided local answers if OpenRouter is off or unavailable. For a local deployment smoke test run PYTHONPATH=. python tests/render_smoke.py after building the web bundle. The readiness endpoint is /healthz. Auto-deploy is disabled. The model footprint has not been validated against a free hosting memory limit. Keep the requested deployment gate closed until full registration, administration, offline behavior, model evaluation, load, privacy and independent release checks pass.
