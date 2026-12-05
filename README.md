# MCPJungle Sidebar

A read-only OpenCode V2 server-plus-GUI plugin for MCPJungle. It adds a pinned
`MCPJungle` panel to the Desktop session side region and an `Open MCPJungle`
command.

## What it shows

- Gateway reachability and version.
- Registered server name, transport, session mode, registry state, and
  membership in the `opencode` tool group.
- Server-name search derived from the current gateway response.
- Per-server tools, fetched only when a server row is expanded.
- Explicit tool-owner lookup across the canonical tool catalog.

Opening the panel, expanding a server, searching, refreshing, and re-showing
the panel never fetch the full tool catalog. The catalog is read only after a
non-blank owner-lookup submit. A successful snapshot caches a minimal
name/enabled index for later explicit lookups in that snapshot; a failed fetch
is not cached.

## Safety boundary

The server adapter uses only loopback HTTP GET requests:

- `/health`
- `/metadata`
- `/api/v0/servers`
- `/api/v0/tool-groups/opencode`
- `/api/v0/tools?server=<encoded-name>`
- `/api/v0/tools` only for the explicit owner lookup

It does not read MCPJungle's database or auth files, invoke mutation or export
commands, follow redirects, or expose environment variables, commands,
arguments, URLs, headers, authorization values, annotations, or tool input
schemas through RPC or logs. Registry names and descriptions are rendered as
text. No value-level secret detection is claimed for arbitrary free text.

The existing `mcpjungle-opencode` connection is not modified, and the plugin
registers no agent-facing tools or prompts.

Enterprise-mode authentication, remote gateways, token storage, and token
prompts are not supported. A `401` or `403` produces an authentication-required
state.

## Runtime and discovery

- OpenCode Desktop `2.4.4` with bundled server/CLI `2.4.4`.
- OpenCode CLI `2.4.5`.
- `@opencode/plugin` pinned to `2.4.4`.
- Solid `1.9.x`, Vite, and Vitest for the local build/test toolchain.

The package is discovered as `mcpjungle-sidebar` from the global plugin
directory. Its `package.json` intentionally has no `exports` map. Runtime loads
the root `index.js`, `rpc.js`, and `gui-experimental.cjs` entries directly. No
config registration, root loader, or probe directory is used.

## Install from GitHub

Clone into the global OpenCode plugin directory and build:

```sh
git clone https://github.com/duketopceo/mcpjungle-sidebar.git \
  ~/.config/opencode/plugins/mcpjungle-sidebar
cd ~/.config/opencode/plugins/mcpjungle-sidebar
bun install
bun run build
```

Restart OpenCode after installation. Global discovery loads the root
`index.js`, `rpc.js`, and `gui-experimental.cjs` entries. If the plugin lives
somewhere else, add its local directory to the `plugins` array in
`opencode.json` or `opencode.jsonc` instead:

```jsonc
{
  "plugins": ["/absolute/path/to/mcpjungle-sidebar"],
}
```

## Build and verify

From this directory:

```sh
bun install
bun run test
bun run typecheck
bun run build
```

`bun run build` writes `dist/gui-experimental.cjs` and copies it to the root
`gui-experimental.cjs`, which is the file Desktop loads. Keep those two copies
identical.

Discovery checks:

```sh
opencode plugin list
/opt/OpenCode/resources/opencode-cli plugin list
```

Both should list `mcpjungle-sidebar` without load errors. The bundled CLI should
remain version `2.4.4`:

```sh
/opt/OpenCode/resources/opencode-cli --version
```

Tests use fixture-backed HTTP only. Do not stop the gateway or run mutation
commands for verification. Live smoke checks are read-only and must not request
the full tool catalog until an owner lookup is explicitly submitted.