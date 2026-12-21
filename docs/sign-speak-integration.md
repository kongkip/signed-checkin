# Sign-Speak integration and asset setup

Start with the [local setup](../README.md#quick-start). The adapter uses the [Sign-Speak v1 REST API](https://docs.sign-speak.com/) from Django. Keep the API key in the root `.env`, which Compose passes to the backend.

## Models and live checks

The [example configuration](../.env.example) starts recognition and avatar generation in mock mode. IRIS 5 Glimpse is the recommended live recognition model based on the [prototype observations](../README.md#recognition-testing-and-observations). The backend sends `SIGN_SPEAK_MODEL` in `POST /v1/sign/translations` for each recorded clip. Avatar generation uses `SIGN_SPEAK_AVATAR_MODEL` separately.

To enable both live services, set your Sign-Speak key in the root `.env` and use these settings. If you already have a local `.env`, edit those entries in place. Changes to `.env.example` apply when you copy it for a fresh setup.

```dotenv
RECOGNITION_MODE=live
SIGN_SPEAK_MODEL=iris.5.glimpse
AVATAR_MODE=live
SIGN_SPEAK_AVATAR_MODEL=slg.3.md
```

Recreate the backend with `docker compose up -d --force-recreate backend` to load the settings.

Check available models and, with an authorized synthetic ASL sample, run a live check. The media checks call the provider even if the corresponding UI mode is mock.

```sh
docker compose exec backend python manage.py verify_sign_speak --modality slr
docker compose cp /path/to/synthetic-asl-sample.mp4 backend:/tmp/synthetic-asl-sample.mp4
docker compose exec backend python manage.py verify_sign_speak --modality slr --video /tmp/synthetic-asl-sample.mp4
docker compose exec backend rm /tmp/synthetic-asl-sample.mp4
docker compose exec backend python manage.py verify_sign_speak --modality slg \
  --avatar-text "Please come to reception."
```

Use the provider's [model list](https://docs.sign-speak.com/api-reference/models/list-models.md) and [avatar list](https://docs.sign-speak.com/api-reference/avatars/list-avatars.md) to confirm what your account can use. The [verification command](../backend/checkin/management/commands/verify_sign_speak.py) prints the result model for a live recognition job. A successful job verifies the integration for that clip. Evaluating the translation requires a signer or qualified reviewer.

## Static ASL instructions

[The content registry](../backend/checkin/asl_registry.py) maps stable IDs to fixed interface copy. The frontend offers a playback control when a matching video is available. A new installation can generate assets in live avatar mode or import existing videos.

```sh
docker compose exec backend python manage.py generate_asl_content --dry-run
docker compose exec backend python manage.py generate_asl_content
```

Generated clips are marked unreviewed. The [generation command](../backend/checkin/management/commands/generate_asl_content.py) preserves reviewed replacements. If their source copy changes, re-import the matching clip. The Compose `aslassets` volume keeps static videos across backend restarts. Mock mode skips generation.

To replace a welcome clip with a reviewed human recording, use an authorized video matched to the registry text.

```sh
docker compose cp /path/to/reviewed.mp4 backend:/tmp/reviewed.mp4
docker compose exec backend python manage.py import_asl_video \
  --id welcome.title --file /tmp/reviewed.mp4 \
  --origin human_recorded --review-status reviewed
docker compose exec backend rm /tmp/reviewed.mp4
```

The [import command](../backend/checkin/management/commands/import_asl_video.py) also accepts `--origin reviewed_avatar`. With live avatar mode, a patient can request on-demand signing of a usable translation draft during review. This playback represents the recognized English text and does not validate the original signing.

## Data handling

- Staff use Django sessions with role checks and CSRF protection. The patient tab keeps an expiring ticket token in session storage. The backend stores a hash of the token. The defaults are 24 hours for patient sessions and seven days for ticket retention.
- The app keeps recognition text and confirmed messages. It does not persist the original clip. A public YouTube import uses temporary server storage and is bounded by duration and size. Live recognition uploads input video to Sign-Speak, then attempts provider-side file deletion. Provider retention follows the provider's policies.
- In live avatar mode, the backend proxies protected staff reply videos and keeps provider output URLs server-side. Fixed replies and static interface copy can share cached avatar bytes. The staff dashboard offers preset text replies, while the API also accepts custom text. Custom replies bypass the shared cache. A patient can explicitly request avatar playback of a recognition draft. That playback uses the recognition token and a private, no-store response.
- Explicit live feedback can be forwarded for a returned segment. Failed forwards and mock feedback remain local. Missing provider confidence stays unset.
- Run `docker compose exec backend python manage.py purge_expired` to delete expired local ticket data and stale unused recognitions. Schedule this separately for any longer-lived installation. The command leaves shared avatar assets and provider-side resources in place.

Use synthetic data with authorized signers only. The [restricted DigitalOcean demo](deployment.md) schedules local purging, disables YouTube imports and caps live web operations. Its management commands can still use provider credits when explicitly invoked.
