import { Plugin } from "@opencode/plugin"
import { createMcpJungleClient, type McpJungleClient } from "./mcpjungle"
import { SidebarRpc } from "./rpc"

export type SidebarClient = Pick<
  McpJungleClient,
  "gateway" | "inventory" | "tools" | "ownerLookup" | "dispose"
>

export function createSidebarPlugin(client: SidebarClient) {
  return Plugin.define({
    id: "mcpjungle-sidebar",
    async setup(ctx) {
      const registration = await ctx.rpc.register(SidebarRpc, {
        gateway: async (_input, context) => client.gateway(context.signal),
        inventory: async (_input, context) => client.inventory(context.signal),
        tools: async (input, context) => {
          const args = input as { server?: unknown }
          return client.tools(
            typeof args.server === "string" ? args.server : "",
            context.signal,
          )
        },
        ownerLookup: async (input, context) => {
          const args = input as { query?: unknown }
          return client.ownerLookup(
            typeof args.query === "string" ? args.query : "",
            context.signal,
          )
        },
      })

      return () => {
        registration.dispose()
        client.dispose()
      }
    },
  })
}

export default createSidebarPlugin(createMcpJungleClient())