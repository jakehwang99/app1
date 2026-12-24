# Project: app1 (To-do REST API)

Status: architecture draft for orchestrator review. Not committed.

## Summary

A local JSON REST API for to-do items, built in TypeScript on Node.js with Fastify. Storage is in-memory behind a repository interface. Two stories:

- APP1-S1: to-do CRUD (foundation).
- APP1-S2: search by title substring and/or completed status. Depends on APP1-S1.

## Documents

| File | Content |
|---|---|
| `docs/discovery.md` | Approved discovery: problem, scope, stack (section 6) |
| `docs/hld.md` | High-level design: components, data model, API, search contract, errors |
| `docs/epics.md` | Epics APP1-E1, APP1-E2, APP1-E3 with scope and done criteria |
| `docs/stories.md` | Stories APP1-S1, APP1-S2 with acceptance criteria and dependency |
| `docs/status.md` | Devflow run status (owned by orchestrator) |

## Story and branch plan

| Story | Branch | PR | Status |
|---|---|---|---|
| APP1-S1 | none yet | none yet | not started |
| APP1-S2 | none yet (branch from merged S1) | none yet | blocked on APP1-S1 |

Docs are committed on a branch by the coder before code work starts. No commits made by the architect.

## Stack

- Node.js v24 (host has it), TypeScript strict.
- Fastify with built-in JSON Schema validation.
- Vitest, Fastify `inject`.
- npm, ESLint, Prettier.

## Commands (planned; scripts created in APP1-E1)

| Command | Purpose |
|---|---|
| `npm install` | Install deps |
| `npm run dev` | Start dev server |
| `npm run build` | Compile TypeScript |
| `npm start` | Run compiled server |
| `npm test` | Run Vitest suite |
| `npm run lint` | ESLint and Prettier check |

## Configuration

| Var | Default | Purpose |
|---|---|---|
| `PORT` | 3000 | HTTP port |
| `HOST` | 127.0.0.1 | Bind address |

## Key decisions

- Persistence in-memory only; durable store is a follow-up behind `TodoRepository`.
- Search: `q` substring on title, case-insensitive, literal; `completed` as `true`/`false`; AND-combined; creation order.
- Validation via Fastify JSON Schema, not Zod.
- Error shape: `{ "error": { "code", "message", "details" } }`.
- No pagination, auth, or extra item fields in v1 (assumed; see open items).

## Open items

- Confirm no pagination in v1 (discovery Q5).
- Confirm no auth in v1 (discovery Q3).
- Confirm item fields are title and completed only (discovery Q4).
- Deployment target assumed local only (discovery Q7).
