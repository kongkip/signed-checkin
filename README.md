<img src="frontend/public/branding/logo-icon.png" alt="" width="72">

# Signed Check-In

**A Deaf-centered, ASL-native reception experience with human interpreter coordination.**

Deaf patients can check in using American Sign Language (ASL), decide what reception sees, and receive updates while they wait. Sign-Speak turns recorded signing into editable English drafts and renders staff replies as ASL avatar videos. Patients can ask reception for a human interpreter without translating a video.

**AI-assisted communication. Human interpreter coordination.**

Built for the [Sign-Speak AI Hackathon 2026](https://www.sign-speak.com/hackathon). [Run locally](#quick-start) · [Try the demo](#try-the-demo)

<!-- TODO(demo-video): Add the public or unlisted YouTube or Vimeo submission video URL. -->
<!-- TODO(live-demo): Add a verified live application URL if one becomes available. -->

![React](https://img.shields.io/badge/React-19-087ea4)
![Django](https://img.shields.io/badge/Django-5.2-0c4b33)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791)

![Signed Check-In patient kiosk in live mode, showing the options to check in with ASL or request a human interpreter.](docs/images/patient-kiosk.png)

## The problem

At clinic reception, spoken instructions and announcements can make it difficult for Deaf ASL users to check in, explain a request, ask for an interpreter, or know what happens next while they wait.

## The solution

Signed Check-In gives the patient a kiosk and reception a shared request workflow. The patient controls what gets sent, sees the response and interpreter status in the same thread, and can continue in ASL or written English once the request is open.

## How it works

1. At the kiosk, accept the synthetic-demo consent notice.
2. Open contextual ASL instructions where a video is available. Written instructions stay visible.
3. Record or upload a signed request.
4. In live mode, Sign-Speak translates the clip into an English draft.
5. Replay the original clip and review, edit, or re-record before sending.
6. Select **Yes, confirm and send** to share the message.
7. Reception opens the request in its staff queue.
8. Staff update its status or send a written reply with optional ASL avatar playback.
9. Use **Ask for an interpreter** during check-in or while waiting. Reception tracks the request manually.
10. Continue exchanging updates. Patients can type a reply or sign another message and confirm its translation.

```mermaid
flowchart LR
    P["Deaf patient"] -->|Signed clip| K["Signed Check-In"]
    K -->|Live recognition| S["Sign-Speak services"]
    S -->|English draft| K
    K -->|Draft for review| P
    P -->|Confirmed message| K
    P -->|Direct interpreter request| K
    K -->|Message or interpreter request| R["Reception staff"]
    R -->|Staff coordinates| I["Human interpreter"]
    R -->|Status and written reply| K
    K -->|Live reply text| S
    S -->|ASL avatar video| K
    K -->|Written update and optional ASL| P
```

## Key features

| Feature | Why it matters |
| --- | --- |
| ASL video recognition | Patients can start a request in ASL. |
| Translation review | Patients compare the clip and draft, correct the text, and explicitly confirm. |
| Two-way updates and ASL avatar playback | Patients can follow reception replies and respond from the waiting screen. |
| Direct interpreter requests | Staff can receive and track an interpreter request without AI recognition. |
| Reception dashboard | Staff can filter requests, see conversation history, and update stages. |
| Contextual ASL instructions | Preloaded signing clips explain key actions alongside written English. |
| Alternative inputs | Use a camera, video upload, or supported public YouTube clip. Type replies after check-in. |
| Recognition recovery | Empty or uncertain results block sending. Retry, replace the clip, or ask for an interpreter. |
| Privacy and session controls | Consent, expiring per-ticket access, and staff sign-in limit local demo access. |

## What makes Signed Check-In different

Translation is a draft the patient controls. The original clip stays available during review, and an unusable draft never closes the route to staff. After check-in, both sides can continue the conversation and follow interpreter coordination in the same reception workflow.

## Sign-Speak API integration

The Django backend calls Sign-Speak’s REST API with a server-side key. [API documentation](https://docs.sign-speak.com/)

| Sign-Speak capability | Application usage | Implementation |
| --- | --- | --- |
| Recognition | Upload the clip with `POST /v1/files`, poll `GET /v1/files/{id}`, then submit and poll an ASL translation with `POST /v1/sign/translations` and `GET /v1/sign/translations/{id}`. The backend attempts to delete the uploaded file afterward. | [Adapter](backend/checkin/sign_speak.py) |
| Model discovery | `GET /v1/models` checks account availability. Live recognition uses `SIGN_SPEAK_MODEL`. | [Verification command](backend/checkin/management/commands/verify_sign_speak.py) |
| English-to-Sign generation | `POST /v1/sign/generations` and `GET /v1/sign/generations/{id}` turn written reception replies, fixed instructions, and optional review text into signing-avatar clips. | [Reply and review endpoints](backend/checkin/views.py), [static generation](backend/checkin/management/commands/generate_asl_content.py) |
| Segment feedback | `POST /v1/feedback` sends explicit ratings and optional corrections or comments for a segment returned by live recognition. Mock feedback stays local. | [Feedback endpoint](backend/checkin/views.py), [adapter](backend/checkin/sign_speak.py) |

### Where IRIS 5 fits

IRIS 5 Glimpse (`iris.5.glimpse`) is the successfully tested model for translating recorded ASL into English and the recommended setting for live recognition. The kiosk shows the returned text as an editable draft for check-in and signed follow-up replies. Patients can replay the clip, correct the draft, or record again. Reception receives the message after explicit confirmation. A failed request offers a retry, and an empty or uncertain draft blocks sending. Patients can always request a human interpreter directly. Reception staff coordinate the interpreter and update the request status in the dashboard.

Avatar playback uses a separate English-to-Sign model, `slg.3.md` with `default-female` in the example configuration. See [model verification and asset setup](docs/sign-speak-integration.md).

## Recognition testing and observations

We tested recognition on an ASL recording of a common clinic reception request. The intended English message was “I have a doctor's appointment.”

| Recognition model | Recording conditions | Observed output |
| --- | --- | --- |
| `slr.4.md` | Initial recording | The doctor is examining the patient. You have time. |
| `iris.5.glimpse` | Original recording | Doctor... Portu I have |
| `iris.5.glimpse` | New recording with adjusted camera positioning | I have a doctor's appointment. |

IRIS 5 Glimpse returned the intended message on the final take. These are qualitative observations from individual prototype tests. The recordings differed between takes, so the results cannot isolate the effect of camera position or support a general comparison of model performance. Camera positioning and signer visibility deserve attention, and each draft should remain open to patient review and correction.

## Accessibility and responsible AI

The different recognition outputs are why patients stay in control of what they send. The camera preview has a framing guide and reminders to keep the face and hands visible. Patients can replay the clip to check their framing before translation, then compare it with the editable draft, re-record, or explicitly confirm. Direct interpreter requests stay available throughout the flow. Written instructions and replies remain available when signed playback is unavailable, and patients can type replies once a request is open. AI-generated signing needs Deaf-led review. Reviewed or human-recorded clips can replace generated instructions.

Use synthetic data for non-clinical reception only. Exclude clinical interpretation, medical, and emergency workflows. See [data handling and retention](docs/sign-speak-integration.md#data-handling).

For an invitation-only hackathon demo on an existing Droplet, see the [DigitalOcean deployment runbook](docs/deployment.md).

## Architecture

```mermaid
flowchart LR
    P["Patient kiosk"] --> F["React frontend"]
    R["Reception dashboard"] --> F
    F -->|REST via Vite proxy| D["Django REST backend"]
    D --> DB["PostgreSQL"]
    D -->|Live mode| S["Sign-Speak APIs"]
```

| Layer | Stack |
| --- | --- |
| Frontend | React, TypeScript, Tailwind CSS, Vite |
| Backend | Django, Django REST Framework, Gunicorn |
| Database | PostgreSQL 16 in Compose, SQLite for local tests by default |
| AI services | Sign-Speak recognition and signing-avatar generation |
| Infrastructure | Docker Compose |

## Quick start

Install Docker with Compose v2. Use a browser with camera permission for recording. Localhost supports camera access.

```sh
git clone https://github.com/kongkip/signed-checkin.git
cd signed-checkin
cp .env.example .env
# Edit .env and set DJANGO_SECRET_KEY, STAFF_USERNAME and STAFF_PASSWORD.
docker compose up --build
```

Open the [patient kiosk](http://localhost:5173/kiosk) and [reception dashboard](http://localhost:5173/reception). Sign in to reception with the staff credentials from `.env`. The backend seeds the staff account on startup. Keep `.env` out of Git.

- **Mock (default)** uses preset translations and text-only staff replies. It needs no API key. Previously installed static ASL clips can still play.
- **Live** uses your server-side `SIGN_SPEAK_API_KEY`. Set `RECOGNITION_MODE=live` and `SIGN_SPEAK_MODEL=iris.5.glimpse` for recognition. Set `AVATAR_MODE=live` and `SIGN_SPEAK_AVATAR_MODEL=slg.3.md` for signing videos. Recreate the backend with `docker compose up -d --force-recreate backend`. Static instructions need [generated or imported assets](docs/sign-speak-integration.md#static-asl-instructions).

## Try the demo

1. Open the kiosk and reception in two browser windows. Sign in as staff and accept the kiosk’s consent notice.
2. Record or upload an authorized synthetic appointment request. In mock mode select **Appointment request** under **Practice options**. Live recognition is required to translate the clip itself.
3. Review, edit, and confirm. In reception, open the request, select **Start review**, and send **Please come to reception.** Watch the kiosk for the written reply. Avatar playback requires live avatar mode for generation.
4. Ask for an interpreter from the kiosk. In reception select **Mark interpreter arranged** and check the kiosk tracker.
5. Send “Thank you” as a typed reply, or sign and confirm another clip with live recognition. To try the bypass, start a fresh kiosk session and request an interpreter before recording.

## Testing

```sh
docker compose exec backend python manage.py test
cd frontend
npm ci
npx tsc --noEmit
npm run build
```

The frontend has no standalone test runner. The production build also runs the TypeScript check.

## Limitations and future work

The prototype records interpreter requests and status. Public deployment requires production authentication, authorization, consent, and retention controls.

- Evaluate automated camera framing, signer visibility checks, and recording quality feedback before recognition.
- Evaluate recognition across signers, environments, recording devices, and reception-specific phrases.
- Run Deaf-led usability and translation quality assessments and use the findings to improve how the kiosk communicates recognition uncertainty and helps patients recover.
- Explore integrations with reception systems and professional interpreter providers.

## Author and acknowledgements

Built by **Evans Kiplagat**. Thanks to Sign-Speak for the hackathon and API, and to the React, Django, PostgreSQL, and Docker maintainers.
