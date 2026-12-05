import { readFileSync } from "node:fs"
import { describe, expect, it, vi } from "vitest"
import { createMcpJungleClient } from "../src/mcpjungle"

const servers = JSON.parse(
  readFileSync("test/fixtures/servers.json", "utf8"),
) as unknown[]
const group = JSON.parse(
  readFileSync("test/fixtures/tool-group-opencode.json", "utf8"),
) as Record<string, unknown>
const tools = JSON.parse(
  readFileSync("test/fixtures/tools-github.json", "utf8"),
) as unknown[]
const catalog = JSON.parse(
  readFileSync("test/fixtures/tools-catalog.json", "utf8"),
) as unknown[]

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function requestedPaths(fetchStub: ReturnType<typeof vi.fn>): string[] {
  return fetchStub.mock.calls.map(([input]) => {
    const url = new URL(String(input))
    return `${url.pathname}${url.search}`
  })
}

describe("MCPJungle inventory", () => {
  it("pairs servers with opencode membership using allowlisted fields", async () => {
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname
      if (path === "/api/v0/servers") return json(servers)
      if (path === "/api/v0/tool-groups/opencode") return json(group)
      return json({}, 404)
    })
    const client = createMcpJungleClient({ fetch: fetchStub })

    const result = await client.inventory(new AbortController().signal)

    expect(result).toEqual({
      servers: [
        {
          name: "github",
          transport: "stdio",
          sessionMode: "stateless",
          enabled: true,
          inOpencodeGroup: true,
        },
        {
          name: "beta",
          transport: "streamable_http",
          sessionMode: "stateful",
          enabled: false,
          inOpencodeGroup: false,
        },
        {
          name: "alpha",
          transport: "streamable_http",
          sessionMode: "stateless",
          enabled: true,
          inOpencodeGroup: true,
        },
      ],
    })
    expect(requestedPaths(fetchStub).sort()).toEqual([
      "/api/v0/servers",
      "/api/v0/tool-groups/opencode",
    ])
    const serialized = JSON.stringify(result)
    for (const forbidden of [
      "STRUCTURED_SECRET_SENTINEL",
      "env",
      "command",
      "args",
      "url",
      "description",
      "authorization",
      "sse_endpoint",
    ]) {
      expect(serialized).not.toContain(forbidden)
    }
  })

  it("returns one error when either half of the snapshot fails", async () => {
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname
      if (path === "/api/v0/servers") return json(servers)
      return json({ message: "no" }, 500)
    })
    const client = createMcpJungleClient({ fetch: fetchStub })

    expect(await client.inventory(new AbortController().signal)).toEqual({
      error: "http_error",
    })
  })

  it("rejects malformed inventory responses without raw payloads", async () => {
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname
      if (path === "/api/v0/servers") {
        return json([{ name: "github", env: "STRUCTURED_SECRET_SENTINEL" }])
      }
      return json(group)
    })
    const client = createMcpJungleClient({ fetch: fetchStub })
    const result = await client.inventory(new AbortController().signal)

    expect(result).toEqual({ error: "invalid_response" })
    expect(JSON.stringify(result)).not.toContain("STRUCTURED_SECRET_SENTINEL")
  })
})

describe("MCPJungle tools", () => {
  it("encodes one server name as one query value", async () => {
    const urls: URL[] = []
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      urls.push(new URL(String(input)))
      return json(tools)
    })
    const client = createMcpJungleClient({ fetch: fetchStub })

    const result = await client.tools(
      "name /&?",
      new AbortController().signal,
    )

    expect(urls).toHaveLength(1)
    expect(urls[0]?.pathname).toBe("/api/v0/tools")
    expect(urls[0]?.searchParams.get("server")).toBe("name /&?")
    expect([...urls[0]!.searchParams.keys()]).toEqual(["server"])
    expect(result.tools?.[0]).toEqual({
      name: "github__create_repository",
      description: "Create a repository",
      enabled: true,
    })
    const serialized = JSON.stringify(result)
    for (const forbidden of [
      "STRUCTURED_SECRET_SENTINEL",
      "input_schema",
      "annotations",
      "CreatedAt",
      "DeletedAt",
    ]) {
      expect(serialized).not.toContain(forbidden)
    }
  })

  it("keeps empty tool lists valid and never emits raw error details", async () => {
    const fetchStub = vi.fn(async () => json([]))
    const client = createMcpJungleClient({ fetch: fetchStub })

    expect(await client.tools("github", new AbortController().signal)).toEqual(
      { tools: [] },
    )
  })
})

describe("MCPJungle owner lookup", () => {
  it("requires a successful snapshot before reading the catalog", async () => {
    const fetchStub = vi.fn(async () => json(catalog))
    const client = createMcpJungleClient({ fetch: fetchStub })

    expect(
      await client.ownerLookup("create_repository", new AbortController().signal),
    ).toEqual({ error: "no_snapshot" })
    expect(fetchStub).not.toHaveBeenCalled()
  })

  it("fetches one minimal index per snapshot and shares concurrent reads", async () => {
    let catalogCalls = 0
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      if (url.pathname === "/api/v0/servers") return json(servers)
      if (url.pathname === "/api/v0/tool-groups/opencode") return json(group)
      if (url.pathname === "/api/v0/tools") {
        catalogCalls += 1
        await gate
        return json(catalog)
      }
      return json({}, 404)
    })
    const client = createMcpJungleClient({ fetch: fetchStub })
    await client.inventory(new AbortController().signal)

    const first = client.ownerLookup(
      "create_repository",
      new AbortController().signal,
    )
    const second = client.ownerLookup(
      "search_repositories",
      new AbortController().signal,
    )
    release?.()
    const [firstResult, secondResult] = await Promise.all([first, second])

    expect(catalogCalls).toBe(1)
    expect(firstResult).toMatchObject({
      matches: [
        {
          name: "alpha__create_repository",
          ownerServer: "alpha",
          inOpencodeGroup: true,
        },
        {
          name: "github__create_repository",
          ownerServer: "github",
          inOpencodeGroup: true,
        },
        {
          name: "orphan__create_repository",
          ownerServer: "orphan",
          inOpencodeGroup: null,
        },
        {
          name: "github__nested__create_repository",
          ownerServer: "github",
          inOpencodeGroup: true,
        },
      ],
      total: 4,
    })
    expect(secondResult).toMatchObject({
      matches: [
        {
          name: "alpha__search_repositories",
          ownerServer: "alpha",
          inOpencodeGroup: true,
        },
      ],
      total: 1,
    })
    const serialized = JSON.stringify([firstResult, secondResult])
    for (const forbidden of [
      "STRUCTURED_SECRET_SENTINEL",
      "input_schema",
      "annotations",
      "description",
    ]) {
      expect(serialized).not.toContain(forbidden)
    }
  })

  it("does not cache failures and refetches only after explicit retry", async () => {
    let catalogCalls = 0
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      if (url.pathname === "/api/v0/servers") return json(servers)
      if (url.pathname === "/api/v0/tool-groups/opencode") return json(group)
      if (url.pathname === "/api/v0/tools") {
        catalogCalls += 1
        return catalogCalls === 1 ? json({}, 500) : json(catalog)
      }
      return json({}, 404)
    })
    const client = createMcpJungleClient({ fetch: fetchStub })
    await client.inventory(new AbortController().signal)

    expect(
      await client.ownerLookup("create_repository", new AbortController().signal),
    ).toEqual({ error: "http_error" })
    expect(
      await client.ownerLookup("create_repository", new AbortController().signal),
    ).toMatchObject({ total: 4 })
    expect(catalogCalls).toBe(2)
  })

  it("invalidates the owner index on a successful inventory refresh", async () => {
    let catalogCalls = 0
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      if (url.pathname === "/api/v0/servers") return json(servers)
      if (url.pathname === "/api/v0/tool-groups/opencode") return json(group)
      if (url.pathname === "/api/v0/tools") {
        catalogCalls += 1
        return json(catalog)
      }
      return json({}, 404)
    })
    const client = createMcpJungleClient({ fetch: fetchStub })
    await client.inventory(new AbortController().signal)
    await client.ownerLookup("create_repository", new AbortController().signal)
    await client.inventory(new AbortController().signal)
    await client.ownerLookup("create_repository", new AbortController().signal)

    expect(catalogCalls).toBe(2)
  })

  it("caps broad matches at 50 and reports the total", async () => {
    const many = Array.from({ length: 60 }, (_, index) => ({
      name: `github__tool_${index}`,
      enabled: true,
    }))
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      if (url.pathname === "/api/v0/servers") return json(servers)
      if (url.pathname === "/api/v0/tool-groups/opencode") return json(group)
      if (url.pathname === "/api/v0/tools") return json(many)
      return json({}, 404)
    })
    const client = createMcpJungleClient({ fetch: fetchStub })
    await client.inventory(new AbortController().signal)

    const result = await client.ownerLookup(
      "tool",
      new AbortController().signal,
    )
    expect(result).toMatchObject({ total: 60 })
    expect(result.matches).toHaveLength(50)
  })
})
