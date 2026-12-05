import { Command, MenuItem, Panel, Plugin } from "@opencode/plugin/gui"
import { Panel as McpJunglePanel, type PanelRpc } from "./panel"
import { SidebarRpc } from "./rpc"

const PANEL_TAB_ID = "servers"
const PANEL_KEY = `mcpjungle-sidebar:${PANEL_TAB_ID}`

const serversTab = {
  id: PANEL_TAB_ID,
  title: "MCPJungle",
  icon: "mcp",
  pinned: true,
  draggable: false,
  closable: false,
} as const

export default Plugin.define({
  setup(ctx) {
    const rpc: PanelRpc = {
      gateway: (signal) =>
        ctx.client.rpc(SidebarRpc).gateway({}, { signal }) as ReturnType<
          PanelRpc["gateway"]
        >,
      inventory: (signal) =>
        ctx.client.rpc(SidebarRpc).inventory({}, { signal }) as ReturnType<
          PanelRpc["inventory"]
        >,
      tools: (server, signal) =>
        ctx.client.rpc(SidebarRpc).tools({ server }, { signal }) as ReturnType<
          PanelRpc["tools"]
        >,
      ownerLookup: (query, signal) =>
        ctx.client
          .rpc(SidebarRpc)
          .ownerLookup({ query }, { signal }) as ReturnType<
          PanelRpc["ownerLookup"]
        >,
    }

    const open = () => {
      const session = ctx.sessions.current()
      if (session) {
        ctx.layout.open(PANEL_KEY, session, {
          tab: "select",
          background: true,
        })
      }
    }

    ctx.add(Command, () => {
      const session = ctx.sessions.current()
      return {
        id: "open",
        title: "Open MCPJungle",
        group: "MCPJungle",
        enabled: !!session,
        run: open,
      }
    })

    ctx.add(MenuItem, () => {
      const session = ctx.sessions.current()
      return {
        menu: "session.panel" as const,
        id: "servers",
        title: "MCPJungle",
        icon: "mcp" as const,
        keybind: `${ctx.id}.open`,
        opened:
          !!session &&
          ctx.layout.state(PANEL_KEY, session) !== "closed",
        run: open,
      }
    })

    ctx.add(Panel, {
      id: PANEL_TAB_ID,
      region: "side",
      width: "narrow",
      list: () => [serversTab],
      render: () => <McpJunglePanel rpc={rpc} ui={ctx.ui} />,
    })
  },
})