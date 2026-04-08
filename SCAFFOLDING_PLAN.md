# TownSquare Scaffolding Plan

## 1. Target Layout

```text
/apps
  /server
  /web
/tests
  /e2e
/infra
  /docker
  /scripts
/docs
```

Keep it lean. Do not introduce a separate `shared/` directory yet.

## 2. Root Files

```text
/package.json
/bunfig.toml
/tsconfig.base.json
/tsconfig.json
/ultracite.json
/.editorconfig
/.gitignore
/.env.example
/README.md
/PRD.md
/TECHNICAL_PLAN.md
/SCAFFOLDING_PLAN.md
```

## 3. `apps/server`

Use Hono for the whole backend and Hono RPC as the typed API surface.

```text
/apps/server
  /package.json
  /tsconfig.json
  /drizzle.config.ts
  /src
    /index.ts
    /app.ts
    /env.ts
    /routes
      /actors.ts
      /sessions.ts
      /messages.ts
      /events.ts
      /members.ts
      /joins.ts
      /invites.ts
      /activity.ts
    /rpc
      /client.ts
      /types.ts
    /middleware
      /request-id.ts
      /error-handler.ts
      /rate-limit.ts
    /db
      /client.ts
      /schema.ts
      /relations.ts
      /migrations
    /protocol
      /commands
      /queries
    /agents
      /runtime.ts
      /providers
        /fireworks.ts
    /realtime
```

Key rule:

- `protocol/` owns session-platform logic
- `agents/` owns hosted-agent execution
- `db/` owns Drizzle schema and migrations

Backend libraries:

- Hono
- Drizzle
- Effect v4
- AI SDK

## 4. `apps/web`

```text
/apps/web
  /package.json
  /tsconfig.json
  /vite.config.ts
  /index.html
  /src
    /main.tsx
    /router.tsx
    /routeTree.gen.ts
    /styles.css
    /lib
      /env.ts
      /rpc.ts
      /query-client.ts
      /utils.ts
    /routes
      /__root.tsx
      /index.tsx
      /sessions
        /new.tsx
      /s
        /$sessionSlug.tsx
    /components
    /features
      /sessions
      /messages
      /members
      /invites
      /activity
    /hooks
```

Frontend libraries:

- TanStack Router
- TanStack Query
- shadcn/ui
- Chat SDK

Type safety approach:

- consume Hono RPC types directly from the server export surface
- do not maintain a second hand-written contract layer

## 5. `tests/e2e`

```text
/tests/e2e
  /package.json
  /tsconfig.json
  /playwright.config.ts
  /src
    /fixtures
    /specs
```

## 6. `infra`

```text
/infra
  /docker
    /docker-compose.yml
  /scripts
    /dev
    /db
    /ci
```

Recommended DB scripts:

- `generate.ts`
- `migrate.ts`
- `seed.ts`

## 7. Dependency Direction

Allowed:

- `apps/web -> apps/server` for exported Hono RPC type surfaces only
- `tests/e2e -> apps/server` if needed for typed helpers

Avoid:

- `apps/web -> apps/server` runtime internals
- `apps/web -> apps/server/db/*`
- `apps/web -> apps/server/agents/*`
- `apps/web -> apps/server/env.ts`

## 8. First Scaffold Milestone

The first useful scaffold should include:

- root workspace files
- Hono server app
- Hono RPC export surface
- TanStack web app
- Drizzle setup
- infra folder with local Compose
- E2E package

## 9. Final Stack Summary

- FE: TanStack + shadcn/ui + Chat SDK
- BE: Hono + Hono RPC + Drizzle + Effect v4 + AI SDK
- model provider: Fireworks first
- runtime: Bun
