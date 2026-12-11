# Finora

Personal finance ledger plus data-backed investment advice. Spec: `.scratch/finora-agent/spec.md`.

## Run

```
cp .env.example .env
docker compose up --build
```

Open http://localhost:3000 (the only published port, bound to 127.0.0.1 only).

**Assumption:** Finora is single-user and runs on your own machine; it is not exposed to the network. There is no login. To expose it you must add authentication yourself, which is outside the MVP.

The api, Postgres and vnstock stay on the Docker network. Prisma migrations run when the api starts. Check the api: `docker compose exec api node -e "fetch('http://localhost:4000/health').then(r=>console.log(r.status))"`.

There is no login yet: add authentication before exposing this beyond localhost.

Data sent to a cloud LLM: chat questions and the figures the agent looks up (Ledger, Portfolio, prices), receipt images, and the content of statement files (CSV, Excel, PDF; long account/card numbers are masked first) go to the LLM provider you configure in `.env`. Transaction notes and the investment profile can travel with them. PDF passwords are used in memory only. The web app repeats both notes under Cài đặt.

## Test

```
npm install
npm test
```

`npm test` starts a throwaway pgvector Postgres on host port 5433 (`docker-compose.test.yml`), builds `@finora/shared` and runs the api tests. Tests boot the real api and go through HTTP/SSE only (`apps/api/test/harness`): real Postgres, a fake Price Source (fresh/stale/error) and a fake scripted LLM provider. The LLM module is tested against a mock OpenAI-compatible server, no provider keys needed; jest runs with `--experimental-vm-modules` because pi-ai is ESM-only (see `docs/adr/0001-llm-module-on-pi-ai.md`). Override the database with `TEST_DATABASE_URL`. Stop the test DB with `npm run test:db:down`.

Guardrail evaluation with a real LLM (manual, costs tokens, needs keys): `npm run eval:guardrails -w @finora/api`; see `apps/api/test/README.md` for the steps and for when it is mandatory.

## Layout

- `apps/api`: NestJS + Prisma (Ledger, agent, Price Source adapters)
- `apps/web`: Next.js + shadcn/ui
- `packages/shared`: shared types
- `vnstock/`: Python container wrapping vnstock (stub with `/health`)

## License

[PolyForm Noncommercial 1.0.0](LICENSE): free for personal, educational and other noncommercial use. Commercial use is not permitted.
