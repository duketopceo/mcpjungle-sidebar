import { readFileSync } from "node:fs"
import { describe, expect, it, vi } from "vitest"
import { createMcpJungleClient } from "../src/mcpjungle"

type GatewayFixture = {
  health: unknown
  metadata: unknown
}

const fixture = JSON.parse(
  readFileSync("test/fixtures/gateway.json", "utf8"),
) as GatewayFixture

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  })
}

describe("MCPJungle gateway adapter", () => {
  it("reads health and metadata only with loopback GET requests", async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, init })
      if (url.endsWith("/health")) return json(fixture.health)
      if (url.endsWith("/metadata")) return json(fixture.metadata)
      return json({}, 404)
    })
    const client = createMcpJungleClient({ fetch: fetchStub })

    const result = await client.gateway(new AbortController().signal)

    expect(result).toEqual({ reachable: true, version: "v0.4.7-test" })
    expect(calls.map((call) => new URL(call.url).pathname).sort()).toEqual([
      "/health",
      "/metadata",
    ])
    for (const call of calls) {
      expect(call.init?.method).toBe("GET")
      expect(call.init?.redirect).toBe("error")
      expect(call.init?.signal).toBeInstanceOf(AbortSignal)
      expect(new URL(call.url).origin).toBe("http://127.0.0.1:8080")
    }
    expect(JSON.stringify(result)).not.toContain("STRUCTURED_SECRET_SENTINEL")
  })

  it("keeps gateway reachable when metadata is malformed and never returns the raw body", async () => {
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/health")) return json(fixture.health)
      return json({ unexpected: "STRUCTURED_SECRET_SENTINEL" })
    })
    const client = createMcpJungleClient({ fetch: fetchStub })

    const result = await client.gateway(new AbortController().signal)

    expect(result).toMatchObject({
      reachable: true,
      versionError: "invalid_response",
    })
    expect(result).not.toHaveProperty("version")
    expect(JSON.stringify(result)).not.toContain("STRUCTURED_SECRET_SENTINEL")
  })

  it("maps connection failure to a safe unavailable state", async () => {
    const fetchStub = vi.fn(async () => {
      throw new TypeError("connect ECONNREFUSED 127.0.0.1:8080")
    })
    const client = createMcpJungleClient({ fetch: fetchStub })

    const result = await client.gateway(new AbortController().signal)

    expect(result).toMatchObject({
      reachable: false,
      statusError: "unavailable",
    })
    expect(JSON.stringify(result)).not.toContain("ECONNREFUSED")
  })

  it("does not follow redirects", async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      throw new TypeError("redirect mode is set to error")
    })
    const client = createMcpJungleClient({ fetch: fetchStub })

    const result = await client.gateway(new AbortController().signal)

    expect(calls).toHaveLength(2)
    expect(calls.every((call) => call.init?.redirect === "error")).toBe(true)
    expect(calls.every((call) => new URL(call.url).origin === "http://127.0.0.1:8080")).toBe(true)
    expect(JSON.stringify(result)).not.toContain("redirect mode")
  })
})