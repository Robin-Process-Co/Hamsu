# Hamsu main-plane PWA (frontend)

Next.js Pages Router application for the user-facing PWA (`architecture.md` Decision D-068: standalone SSR + `next-i18next`).

## Scoped milestone

Authentication UI only:

- `/auth/login`
- `/auth/register`
- `/auth/recover/password`
- `/auth/recover/username`

Identity-service HTTP contracts are not connected. Forms fail closed and never simulate successful authentication.

## Scripts

```bash
npm run dev
npm run lint
npm run build
```

Default locale is Persian (`fa`); English is `en`.
