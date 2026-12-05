import type { ServerSummary } from "./rpc"

export type ToolIndexEntry = {
  name: string
  enabled: boolean
}

export type OwnerMatch = {
  name: string
  enabled: boolean
  ownerServer: string
}

export type OwnerIndexResult = {
  matches: OwnerMatch[]
  total: number
}

const OWNER_MATCH_LIMIT = 50

function compareText(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

export function visibleServers(
  servers: readonly ServerSummary[],
  query: string,
): ServerSummary[] {
  const normalized = query.trim().toLowerCase()
  return servers
    .map((server, index) => ({ server, index }))
    .filter(
      ({ server }) =>
        !normalized || server.name.toLowerCase().includes(normalized),
    )
    .sort(
      (left, right) =>
        compareText(left.server.name, right.server.name) ||
        left.index - right.index,
    )
    .map(({ server }) => server)
}

export function groupMemberCount(servers: readonly ServerSummary[]): number {
  return servers.reduce(
    (count, server) => count + (server.inOpencodeGroup ? 1 : 0),
    0,
  )
}

export function ownerFromServer(toolName: string): string | undefined {
  const separator = toolName.indexOf("__")
  if (separator <= 0 || separator + 2 >= toolName.length) return undefined
  return toolName.slice(0, separator)
}

function exactRank(toolName: string, query: string): number {
  const name = toolName.toLowerCase()
  if (name === query) return 0
  const owner = ownerFromServer(toolName)
  if (!owner) return 2
  const bareTool = toolName.slice(owner.length + 2).toLowerCase()
  return bareTool === query ? 1 : 2
}

export function findOwnerMatches(
  index: readonly ToolIndexEntry[],
  query: string,
  limit: number = OWNER_MATCH_LIMIT,
): OwnerIndexResult {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return { matches: [], total: 0 }

  const matches: { match: OwnerMatch; rank: number; index: number }[] = []
  index.forEach((entry, indexInCatalog) => {
    const ownerServer = ownerFromServer(entry.name)
    if (!ownerServer) return
    if (!entry.name.toLowerCase().includes(normalized)) return
    matches.push({
      match: {
        name: entry.name,
        enabled: entry.enabled,
        ownerServer,
      },
      rank: exactRank(entry.name, normalized),
      index: indexInCatalog,
    })
  })

  matches.sort(
    (left, right) =>
      left.rank - right.rank ||
      compareText(left.match.name, right.match.name) ||
      left.index - right.index,
  )

  return {
    matches: matches.slice(0, limit).map((entry) => entry.match),
    total: matches.length,
  }
}

export function errorLabel(code: string): string {
  switch (code) {
    case "auth_required":
      return "MCPJungle requires authentication. This read-only panel cannot sign in."
    case "timeout":
      return "MCPJungle took too long to respond."
    case "invalid_response":
      return "MCPJungle returned an unexpected response."
    case "http_error":
      return "MCPJungle could not complete the request."
    case "no_snapshot":
      return "The server inventory has not loaded yet."
    default:
      return "MCPJungle is unavailable."
  }
}

export function transportLabel(transport: string): string {
  if (transport === "stdio") return "stdio"
  if (transport === "streamable_http") return "streamable HTTP"
  if (transport === "sse") return "SSE"
  return transport
}

export function sessionModeLabel(sessionMode: string): string {
  return sessionMode
}

export function absoluteTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString()
}