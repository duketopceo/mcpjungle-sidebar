# AGENTS.md — mcpjungle-sidebar

Read-only OpenCode V2 server-plus-GUI plugin for inspecting MCPJungle from the
Desktop session side region. The authoritative product and safety constraints
are in the plugin README and the implementing plan.

## Commands

- `bun install`
- `bun run test`
- `bun run typecheck`
- `bun run build`

## Invariants

- Do not mutate MCPJungle or OpenCode configuration.
- Do not read MCPJungle databases, auth files, or configuration exports.
- Keep RPC results on the allowlisted display DTOs in `src/rpc.ts`.
- Keep the full `/api/v0/tools` request behind the explicit owner-lookup action.
- Do not add an exports map or a config-registration fallback. Discovery uses
  root `index.js`, `rpc.js`, and `gui-experimental.cjs`.
- Build with `bun run build`; it copies `dist/gui-experimental.cjs` to the
  tracked root runtime bundle.

## Current status

- U1-U4 implemented.
- 27 fixture-backed tests pass, typecheck and production build pass.
- Desktop UI interaction, CLI discovery, and live read-only verification are
  separate release checks in the implementing session.

## Overlay / runtime notes

- This repository is also the live global plugin directory under
  `~/.config/opencode/plugins/mcpjungle-sidebar`. Keep `node_modules` untracked
  and do not move the runtime entry files.
- OpenCode Desktop/CLI versions are not stated with npm `latest`; keep
  `@opencode/plugin` pinned to `2.4.4` until compatibility is reverified.
