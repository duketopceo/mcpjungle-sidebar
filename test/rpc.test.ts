import { describe, expect, it, vi } from "vitest"
import { createSidebarPlugin } from "../src/index"
import { SidebarRpc } from "../src/rpc"
import type { GatewayStatus } from "../src/mcpjungle"

const reachable: GatewayStatus = {
  reachable: true,
  version: "v0.4.7-test",
}

type Handler = (
  input: unknown,
  context: { signal: AbortSignal },
) => Promise<unknown>

describe("sidebar RPC", () => {
  it("publishes gateway, inventory, tools, and owner-lookup methods", () => {
    expect(SidebarRpc.id).toBe("mcpjungle-sidebar")
    expect(Object.keys(SidebarRpc.methods).sort()).toEqual([
      "gateway",
      "inventory",
      "ownerLookup",
      "tools",
    ])
  })

  it("registers all handlers and disposes registration and owner state", async () => {
    const dispose = vi.fn()
    const clientDispose = vi.fn()
    let captured:
      | {
          gateway: Handler
          inventory: Handler
          tools: Handler
          ownerLookup: Handler
        }
      | undefined
    const register = vi.fn(async (_definition: unknown, handlers: typeof captured) => {
      captured = handlers
      return { dispose }
    })
    const client = {
      gateway: vi.fn(async () => reachable),
      inventory: vi.fn(async () => ({ servers: [] })),
      tools: vi.fn(async () => ({ tools: [] })),
      ownerLookup: vi.fn(async () => ({ matches: [], total: 0 })),
      dispose: clientDispose,
    }
    const plugin = createSidebarPlugin(client)
    const cleanup = await plugin.setup({
      rpc: { register },
    } as unknown as Parameters<typeof plugin.setup>[0])

    expect(register).toHaveBeenCalledOnce()
    expect(register.mock.calls[0]?.[0]).toBe(SidebarRpc)
    expect(captured).toBeDefined()
    const signal = new AbortController().signal
    expect(await captured!.gateway({}, { signal })).toEqual(reachable)
    expect(await captured!.inventory({}, { signal })).toEqual({ servers: [] })
    expect(await captured!.tools({ server: "github" }, { signal })).toEqual({
      tools: [],
    })
    expect(client.tools).toHaveBeenCalledWith("github", signal)
    expect(
      await captured!.ownerLookup({ query: "create_repository" }, { signal }),
    ).toEqual({ matches: [], total: 0 })
    expect(client.ownerLookup).toHaveBeenCalledWith("create_repository", signal)

    await cleanup?.()
    expect(dispose).toHaveBeenCalledOnce()
    expect(clientDispose).toHaveBeenCalledOnce()
  })
})