# Repository guidance
- Keep API secrets server-side. Never commit .env.
- Preserve direct human escalation even when recognition fails.
- Use synthetic examples only. No medical or emergency workflows.
- Do not invent confidence scores or assert provider retention guarantees.
- Frontend: npm run build. Backend: python manage.py test. Verify live API contract against official docs before modifying the adapter.
- This is a local demo; implement authentication, authorization, consent and retention controls before any public deployment.
