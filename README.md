# Signed Check-In

Local hackathon MVP, not a clinical product. React/TypeScript/Tailwind, Django REST Framework, PostgreSQL and Docker Compose. **Use synthetic data only. No medical, emergency or clinical interpretation workflows. Never expose this demo publicly.**

The app supports a tablet-friendly patient kiosk, an ASL-first bilingual interface with selectable ASL-first, bilingual and English-first preferences, direct human interpreter escalation, two-way patient/reception replies, a staff-authenticated reception queue, per-ticket patient session tokens, explicit feedback on recognition results, centrally managed static ASL content, optional live Sign-Speak recognition, and optional live ASL signing-avatar replies from reception. Mock mode remains the default and needs no API key.

![Signed Check-In patient kiosk in live mode, showing the options to check in with ASL or request a human interpreter.](docs/images/patient-kiosk.png)

## Run

```sh
cp .env.example .env
# Change STAFF_PASSWORD and DJANGO_SECRET_KEY for your local demo.
docker compose up --build
```

Open http://localhost:5173.

Default local `.env.example` values:

- `RECOGNITION_MODE=mock`, `AVATAR_MODE=mock`
- `SIGN_SPEAK_MODEL=slr.4.md`, `SIGN_SPEAK_AVATAR_MODEL=slg.3.md`, `SIGN_SPEAK_AVATAR_ID=default-female`
- `STAFF_USERNAME=reception` / `STAFF_PASSWORD=local-demo-reception` (seeded at backend start by `ensure_demo_staff`)
- `RETENTION_DAYS=7`, `PATIENT_SESSION_HOURS=24`, `YOUTUBE_MAX_SECONDS=60`, `ASL_PLAYBACK_RATE=20/min`
- Optional `ASL_ASSET_DIR` (default `backend/asl_assets`; Docker uses `/app/asl_assets` in the `aslassets` volume)
- `RECOGNITION_MODE=live` requires `SIGN_SPEAK_API_KEY` and `SIGN_SPEAK_MODEL`
- `AVATAR_MODE=live` requires `SIGN_SPEAK_API_KEY`; recognition and avatar modes are independent

No API secret is sent to the browser. The `.env` file is ignored by git and Docker build contexts.

### Patient kiosk (mock mode)

1. Agree to the synthetic-demo consent notice; enter an optional appointment code.
2. Record up to 15 seconds with the camera, upload an MP4/WebM/MOV under 30 MB, or paste a public YouTube link (downloaded temporarily, up to 60 seconds by default, then deleted server-side).
3. Preview and play back the recording, optionally choose a mock scenario (appointment, changed referral, uncertain), and run the mock translation.
4. Review/correct the text and confirm, or choose **Request a human ASL interpreter directly** at any point.
5. The uncertain scenario disables confirmation and requires retry or direct human escalation. Recognition failures also keep direct escalation available.
6. After sending, the patient session sees staff replies (polls every 2.5 seconds), can reply with typed text or an ASL reply video (record/upload, translate, review and confirm), can request a human ASL interpreter again from the sent screen, and can submit feedback. Mock feedback is local only.
7. In live avatar mode, a staff reply also appears as a signing-avatar video with the text reply kept below as the fallback. In mock mode or if avatar generation fails, the patient still sees the text reply.
8. Patient replies appear in the conversation history for both the patient and reception. They are stored as ticket messages and are not sent to the avatar service; staff updates (the four fixed replies) can be signed in live avatar mode.

### ASL-first bilingual interface and static ASL content

- **Preferences:** the patient kiosk defaults to `ASL-first`, with `Bilingual` and `English-first` selectable from a compact language control. The preference is stored in `localStorage`. Written English always stays visible so nobody loses the text if a video is unavailable.
- **Reusable components:** `ASLProvider` loads the content catalog, persists the preference and coordinates a single-active-video registry so playing one video pauses others. `ASLTrigger` is the shared compact icon trigger (the supplied two-hand PNG in a 44px target); `ASLSection` groups related copy into one meaningful signed section with a single trigger, ordered for ASL-first, bilingual or English-first. `ASLPlaybackButton` remains as a compatibility alias. A one-time welcome hint introduces the icon, and `ASLPlayer` renders a fixed-frame video with external play/pause, replay and fullscreen controls below the signer, loading/error/retry states and protected-blob support. Original/preview videos in the patient flow also register with the same single-active-video registry.
- **Central registry:** `backend/checkin/asl_registry.py` holds stable IDs, categories, exact source text and relative video paths for welcome messages, instructions, confirmation prompts, status updates, errors and interpreter requests. The frontend only attaches playback to copy whose text matches a registry entry.
- **API:** `GET /api/asl/content/` returns the registry with availability, origin and review status (no provider URLs or secrets). `GET /api/asl/content/<content_id>/video/` serves the registered video with range support and returns `404` when an asset is missing or stale; the UI simply hides the playback control and keeps the written text.
- **Generate static videos:** in live avatar mode, generate missing or outdated videos into `StaticAslAsset` and `ASL_ASSET_DIR`:

  ```sh
  docker compose exec backend python manage.py generate_asl_content --dry-run
  docker compose exec backend python manage.py generate_asl_content
  # Optional: limit to specific stable IDs or regenerate current AI assets.
  docker compose exec backend python manage.py generate_asl_content --id welcome.title --force
  ```

  Generated videos are marked `origin=generated` and `review_status=unreviewed`. Provider videos are also recorded in `CachedAvatarReply` keyed by normalized text plus avatar config, so re-runs, retries and content IDs sharing text reuse the cached video without duplicate Sign-Speak calls. In `AVATAR_MODE=mock`, the command makes no provider calls and reports `skipped_mock`; nothing is fabricated.
- **Replace with reviewed or human-recorded ASL:** import a reviewed avatar video or a human ASL recording over the same stable ID without changing any UI component:

  ```sh
  docker compose cp /path/to/reviewed.mp4 backend:/tmp/reviewed.mp4
  docker compose exec backend python manage.py import_asl_video \
    --id welcome.title --file /tmp/reviewed.mp4 \
    --origin human_recorded --review-status reviewed
  # Use --origin reviewed_avatar for a reviewed Sign-Speak avatar video.
  ```

  Reviewed/human assets are never overwritten by `generate_asl_content`. If the registry source text changes, the asset is reported as `outdated_reviewed` and is not served until re-imported or reviewed.
- **Optional review playback:** in live avatar mode only, the translation review screen can generate an on-demand ASL playback of the recognized text via `POST /api/asl/review/` (requires the unconsumed recognition ID/token, throttled by `ASL_PLAYBACK_RATE`, returns bytes with `Cache-Control: private, no-store`, and is not added to the shared cache). The screen labels it as optional AI-generated playback that does not check or verify the translation. The control is hidden in mock mode.
- **Dynamic reception replies:** staff replies continue to use the existing on-demand signing-avatar path and are rendered with `ASLPlayer` and the written reply kept as the exact fallback.
- **Human escalation preserved:** the pinned interpreter bar, direct escalation path, interpreter trackers and escalation messaging remain available regardless of ASL content availability or recognition failure.

### Reception workflow

Open **Reception** and sign in with the seeded staff account. Staff can search and filter requests, view confirmed text or "no AI translation shared", conversation history (typed patient replies, translated ASL replies and human-interpreter requests), patient feedback and the ASL avatar status, update request stages/interpreter status, and send one of the four fixed replies. In live avatar mode, sending a fixed reply creates or reuses a signing-avatar video synchronously before the update returns (usually a few seconds). Signing out ends the staff session. The queue, reply, and avatar endpoints are not accessible without a staff session or the matching patient token. The reception workspace exposes only the four fixed replies (the staff API also accepts custom text, which is signed per request and not cached, but the UI does not offer it).

## Security and privacy controls in this MVP

- **Staff authentication:** Django session cookies (`HttpOnly`, `SameSite=Lax`), `is_staff` authorization, CSRF enforcement for login, logout and staff mutations, and login throttling.
- **Secure patient sessions:** Each ticket gets an opaque per-ticket token returned once at creation. Only its SHA-256 hash is stored server-side. Patient status and feedback requests send the token in `X-Patient-Token`; the token is scoped to that ticket, expires after `PATIENT_SESSION_HOURS`, and is kept only in that tab's `sessionStorage`. Staff endpoints never use patient tokens.
- **Consent:** Both recognition and ticket creation require explicit consent in the API and UI.
- **Authorization:** Staff queue listing, replies, patient detail, and feedback check roles/tokens server-side. Patient tokens cannot edit staff replies. Patient replies (`POST /api/queue/<id>/messages/`) require the ticket's patient token and valid unexpired session; staff sessions alone cannot post as the patient. Avatar video requests require either a staff session or the ticket's patient token.
- **Patient replies:** Typed replies and direct human-interpreter requests are stored as ticket messages. ASL replies require a valid single-use recognition token (or mock recognition), reject uncertain results, and store the patient-confirmed text. Patient replies are capped at 2000 characters and throttled per IP. They are never sent to the avatar generation service.
- **Avatar video delivery:** Sign-Speak returns a short-lived presigned URL, which is stored server-side only and never exposed to the browser. The backend proxies bytes through `/api/queue/<id>/avatar/`, refreshes the provider URL when it is near expiry or rejected, retries one transient upstream network failure, and the browser loads the authorized response into a local blob URL. Provider job/file IDs and error details are not exposed.
- **Upload checks and throttling:** 30 MB limit, allowed video MIME types, lightweight MP4/QuickTime/WebM container signature check, and per-IP DRF throttles for recognition, ticket creation, patient messages, feedback, login, YouTube import and on-demand review ASL playback (`YOUTUBE_DOWNLOAD_RATE` default `10/min`, `ASL_PLAYBACK_RATE` default `20/min`). Raw input videos are not persisted by this app; they are streamed to the provider only in live mode. Generated avatar videos for the four fixed staff replies are cached server-side in the database keyed by the normalized reply and configured avatar model/id, so repeat fixed replies are served without regeneration; static interface videos are cached in `StaticAslAsset` and `ASL_ASSET_DIR` with provider bytes also shared through `CachedAvatarReply`. Custom staff messages accepted by the API are sent to the avatar provider in live mode but are not stored in that shared cache. Provider job/file IDs and presigned URLs remain server-side.
- **Static ASL content:** the static catalog and videos contain only fixed, synthetic interface copy from the registry; no patient or ticket data is included. `/api/asl/review/` validates a live, unconsumed recognition token, never exposes provider URLs, returns `Cache-Control: private, no-store`, and is throttled. In mock mode, playback is unavailable and makes no provider call.
- **ASL review status:** generated static videos are internally marked `unreviewed`; formal Deaf-led linguistic validation is deferred and not implied by the AI-generated label. Reviewed/human replacements can be imported without UI changes.
- **YouTube links:** `POST /api/video/youtube/` accepts only allow-listed YouTube hosts/URLs (no arbitrary URLs), downloads a public video up to `YOUTUBE_MAX_SECONDS` (default 60) and the 30 MB limit into a fresh temporary directory, streams it back for the normal preview/recognize flow, and deletes the temporary copy once the response ends. The download is throttled. Live streams, longer videos and larger downloads are rejected. In Docker, ffmpeg muxes the audio track; without ffmpeg, the video-only MP4 is used. Nothing from the downloaded video is kept after the request.
- **Retention:** `python manage.py purge_expired` deletes local ticket rows older than `RETENTION_DAYS` and stale unused recognition records. Cached fixed-reply avatar videos are derived only from the fixed synthetic reply strings and stay in `CachedAvatarReply` until removed or the cache is cleared. It does not delete provider-side resources; cleanup of generated avatar outputs at Sign-Speak is a separate provider operation. Run it on a schedule before any longer-lived deployment.
- **Local-demo boundaries:** This still is not a production deployment. Use HTTPS and `DJANGO_SECURE_COOKIES=1`, rotate secrets, review consent/retention policy, add audit logging without video or patient data, and move polling to background jobs before any public deployment.

## Live Sign-Speak mode

Reviewed https://docs.sign-speak.com/quickstart and related API reference pages on December 17, 2026. The adapter in `backend/checkin/sign_speak.py` implements that contract:

- `GET /v1/models` lists models available to the API key.
- `POST /v1/files` sends multipart `purpose=input` **before** `file`; files move `processing -> ready` (or `rejected`).
- `POST /v1/sign/translations` sends `model`, `input.file_id`, `response_format: json` and a unique `Idempotency-Key`; lifecycle statuses are `queued`, `in_progress`, `completed`, `failed`, `canceled`.
- Completed translations read `text`, optional `segments`, and optional provider `confidence`. Missing confidence is stored as `null`; the app never invents confidence scores or segment IDs.
- `POST /v1/feedback` forwards explicit per-segment feedback (`segment_id`, `rating` `good|bad`, optional `correction`/`comment`).
- `POST /v1/sign/generations` creates a signing-avatar video from `model`, `input.text` and `avatar`, with a unique `Idempotency-Key`, and returns `202` with `status: queued`. The adapter polls `GET /v1/sign/generations/{id}` through `queued -> in_progress -> completed` (or `failed`/`canceled`). Completed `output` provides `file_id`, a short-lived `url`, `expires_at`, `mime_type` and `duration_sec`; re-requesting the generation yields a fresh URL.
- `GET /v1/avatars` lists avatars available to the account (verified: `default-female`, `default-male`, `v2-subject-1`, `v2-subject-2`, `v2-subject-3`).
- Best-effort `DELETE /v1/files/{id}` runs after translation. Provider documentation says deleted bytes may remain in backups/abuse records for up to 14 days; this is not a retention guarantee. Do not submit real patient data.

### Configure live mode

```sh
# In .env:
RECOGNITION_MODE=live
AVATAR_MODE=live
SIGN_SPEAK_API_KEY=...
SIGN_SPEAK_MODEL=slr.4.md             # pick from GET /v1/models for your account
SIGN_SPEAK_AVATAR_MODEL=slg.3.md      # pick from GET /v1/models?modality=slg
SIGN_SPEAK_AVATAR_ID=default-female   # pick from GET /v1/avatars
```

Then restart the backend:

```sh
docker compose up -d --force-recreate backend
```

Recognition and avatar generation can be enabled independently. Leave `AVATAR_MODE=mock` to keep the demo off the avatar service even when recognition is live. The `.env.example` model `slr.4.md` and the documentation example `iris.5.glance` are placeholders, not verified entitlements for this account. Check the account's model list first.

### Verify account models and live recognition

Verified against the configured account on December 17, 2026:

- Active SLR models: `iris.5.glimpse`, `iris.5.glance`, `iris.5.view`, `iris.5.gaze`, `slr.4.md`, `slr.4.sm`, `slr.4.xs`, `slr.3.lg`, `slr.3.md`, `slr.3.sm`, `slr.3.xs` (all `ase`).
- Deprecated SLR models: `slr.2.sm`, `slr.2.xs`.
- Active SLG models: `slg.3.md`, `slg.3.sm`, `slg.3.xs`; preview: `slg.3.lg`; deprecated: `slg.2.md`, `slg.2.sm`, `slg.2.xs` (all `ase`, 720p).
- Configured `SIGN_SPEAK_MODEL=slr.4.md` is available and `SIGN_SPEAK_AVATAR_MODEL=slg.3.md` is active.
- Synthetic test-pattern MP4 and WebM files completed the live upload/translation flow and were accepted by the configured model. Because the test pattern contains no ASL signing, the provider returned empty text, `uncertain: true`, 0 segments and `confidence: null`; the app did not fabricate a score and direct human escalation remains the correct path for such videos. Real ASL recognition accuracy still needs a synthetic ASL sample from an authorized source.
- Live avatar generation was verified with `"Please come to reception."` using `slg.3.md` and `default-female`: the provider returned a completed MP4 generation with `segments`, a short-lived output URL and usage, and the browser played the generated video through the authorized proxy endpoint with the text reply fallback still visible. Avatar signing quality is unverified and should be reviewed by Deaf users before any real deployment.
- `.env.example` keeps both `RECOGNITION_MODE=mock` and `AVATAR_MODE=mock`; set them to `live` when you want the app itself to call the provider.

Commands:

```sh
# List models visible to the key (optionally filter by modality).
curl https://api.sign-speak.com/v1/models -H "Authorization: Bearer $SIGN_SPEAK_API_KEY"

# Same check through the app command, including configured-model match status.
docker compose exec backend python manage.py verify_sign_speak --modality slr

# Test live recognition with a synthetic ASL sample video (copy it into the container first).
docker compose cp /path/to/synthetic-asl-sample.mp4 backend:/tmp/synthetic-asl-sample.mp4
docker compose exec backend python manage.py verify_sign_speak --modality slr --video /tmp/synthetic-asl-sample.mp4

# Test live avatar generation for a fixed synthetic reply.
docker compose exec backend python manage.py verify_sign_speak --modality slg \
  --avatar-text "Please come to reception."
```

The command prints only provider-returned values (text, segment count, actual confidence or `null`, job ID, resolved model; for avatars: job ID, avatar/model IDs, file ID, expiry, MIME type, duration and segment count) and never logs the API key. The browser requires a secure context (`localhost` works) for camera access. Uploads may need format conversion depending on provider and browser support. Live recognition polling and synchronous avatar generation each occupy a gunicorn worker; use background jobs before scaling.

### Feedback behavior

- Live mode: explicit feedback is stored locally and forwarded to `POST /v1/feedback` for a provider-returned segment. If the provider rejects it, the feedback remains saved locally with `provider_status=failed` and the UI says so.
- Mock mode: feedback is saved locally with `provider_status=local_only` and is never sent to a provider. There are no fabricated provider segments.
- Direct human escalation tickets have no recognition result and do not accept feedback.

### Avatar reply behavior

- Live avatar mode (`AVATAR_MODE=live`): sending a fixed staff reply uses a cached signing-avatar video for that reply when one exists, so later tickets load immediately without calling Sign-Speak again. A first-time fixed reply generates an ASL video via `POST /v1/sign/generations`, downloads and saves the small MP4 once into `CachedAvatarReply` (keyed by normalized reply text plus the configured avatar model/id), and serves later loads directly from that stored copy. If saving the video bytes fails, the existing server-side provider proxy remains as fallback. If generation fails or times out, the reply is still saved and the patient sees the text fallback with an "avatar unavailable" note. Custom staff messages are also sent to `POST /v1/sign/generations` and shown with a signed video, but are generated per request and are not stored in the shared fixed-reply cache.
- Mock avatar mode (`AVATAR_MODE=mock`, default): no provider call is made. The staff reply is saved as text only and no avatar video is fabricated.
- The patient avatar video is fetched with `X-Patient-Token` and rendered from a local blob URL. The provider presigned URL, file ID, job ID and raw provider error are kept server-side.
- The reception workspace only sends the four fixed replies; the API also signs custom staff text per request in live avatar mode. Use synthetic, non-sensitive wording only and review privacy and consent before adding real patient information to avatar replies.
- Patient replies are conversation messages shown to reception; they are not converted into avatar video and do not trigger Sign-Speak calls beyond the optional ASL recognition flow.

## Tests and builds

Frontend build:

```sh
cd frontend
npm install
npm run build
```

Backend tests (81 tests cover mock contract, upload validation, YouTube URL allow-listing/temporary import/size and duration limits, live recognition and avatar adapter HTTP contracts with fake sessions, avatar authorization/streaming/expiry refresh/failure fallback, fixed-reply avatar caching/keying/range serving, custom reply signing, static ASL registry/catalog/generation/cache/reviewed-import/range serving, on-demand review playback authorization/live-only behavior, two-way patient replies (typed, ASL single-use recognition, escalation) and authorization, confirmation, patient tokens, staff auth/CSRF, throttling, feedback, commands, retention and authorization):

```sh
cd backend
python manage.py test
```

Inside Docker (PostgreSQL):

```sh
docker compose exec backend python manage.py test
docker compose exec frontend npm run build
```

Browser verification performed against the Docker stack: tablet viewport, consent gate, synthetic MP4 upload preview/playback, fake-camera recording preview/playback, mock translation/review/confirm, local feedback, staff sign-in/reply, patient session restore/polling, uncertain-result blocking, direct human escalation, sign-out gating, live recognition uncertain-result handling, live staff reply → ASL avatar video playback with text fallback, patient typed reply → reception conversation history, and sent-screen ASL reply uncertain-result blocking with direct human escalation.

## Next steps

- Verify live recognition and avatar signing quality with an authorized synthetic ASL sample and Deaf user review; do not assume generated signing is clinically or linguistically adequate. Replace generated static videos with reviewed avatar or human-recorded ASL via `import_asl_video`.
- Schedule `purge_expired`, add explicit retention/consent configuration per deployment, add provider-side cleanup for generated avatar outputs, and add audit logs without video or patient data.
- Move synchronous live recognition polling and avatar generation to background jobs/webhooks.
- Complete Deaf-led ASL content review and accessibility testing; real interpreter dispatch integration.
- No medical interpretation, emergency handling or KSL support.
