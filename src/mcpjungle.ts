import type {
  GatewayStatus,
  InventoryResult,
  OwnerLookupResult,
  RpcErrorCode,
  ServerSummary,
  ToolsResult,
} from "./rpc"
import { findOwnerMatches, type ToolIndexEntry } from "./view-model"

export type { GatewayStatus } from "./rpc"

const DEFAULT_BASE_URL = "http://127.0.0.1:8080"
const DEFAULT_TIMEOUT_MS = 5_000

type Fetch = typeof globalThis.fetch

type Snapshot = {
  servers: ServerSummary[]
  serverNames: Set<string>
  groupMembers: Set<string>
  ownerIndex?: ToolIndexEntry[]
  ownerIndexPromise?: Promise<ToolIndexEntry[]>
}

export type McpJungleClient = {
  gateway(signal: AbortSignal): Promise<GatewayStatus>
  inventory(signal: AbortSignal): Promise<InventoryResult>
  tools(server: string, signal: AbortSignal): Promise<ToolsResult>
  ownerLookup(query: string, signal: AbortSignal): Promise<OwnerLookupResult>
  dispose(): void
}

export type McpJungleClientOptions = {
  fetch?: Fetch
  baseUrl?: string
  timeoutMs?: number
}

class McpJungleRequestError extends Error {
  readonly code: RpcErrorCode

  constructor(code: RpcErrorCode) {
    super(code)
    this.name = "McpJungleRequestError"
    this.code = code
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isLoopback(url: URL): boolean {
  return (
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" ||
      url.hostname === "localhost" ||
      url.hostname === "::1") &&
    url.username === "" &&
    url.password === ""
  )
}

function responseError(status: number): RpcErrorCode {
  if (status === 401 || status === 403) return "auth_required"
  return "http_error"
}

function requestError(reason: unknown): RpcErrorCode {
  return reason instanceof McpJungleRequestError
    ? reason.code
    : "unavailable"
}

function invalidResponse(): never {
  throw new McpJungleRequestError("invalid_response")
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0
}

function parseServers(value: unknown): Omit<ServerSummary, "inOpencodeGroup">[] {
  if (!Array.isArray(value)) invalidResponse()
  return value.map((entry) => {
    if (
      !isRecord(entry) ||
      !nonEmptyString(entry.name) ||
      typeof entry.transport !== "string" ||
      typeof entry.session_mode !== "string" ||
      typeof entry.enabled !== "boolean"
    ) {
      invalidResponse()
    }
    return {
      name: entry.name,
      transport: entry.transport,
      sessionMode: entry.session_mode,
      enabled: entry.enabled,
    }
  })
}

function parseGroupMembers(value: unknown): Set<string> {
  if (!isRecord(value) || !Array.isArray(value.included_servers)) {
    invalidResponse()
  }
  const members = new Set<string>()
  for (const name of value.included_servers) {
    if (!nonEmptyString(name)) invalidResponse()
    members.add(name)
  }
  return members
}

function parseTools(value: unknown): { name: string; description: string; enabled: boolean }[] {
  if (!Array.isArray(value)) invalidResponse()
  return value.map((entry) => {
    if (
      !isRecord(entry) ||
      !nonEmptyString(entry.name) ||
      typeof entry.enabled !== "boolean" ||
      (entry.description !== undefined && typeof entry.description !== "string")
    ) {
      invalidResponse()
    }
    return {
      name: entry.name,
      description: entry.description ?? "",
      enabled: entry.enabled,
    }
  })
}

function parseToolIndex(value: unknown): ToolIndexEntry[] {
  if (!Array.isArray(value)) invalidResponse()
  return value.map((entry) => {
    if (
      !isRecord(entry) ||
      !nonEmptyString(entry.name) ||
      typeof entry.enabled !== "boolean"
    ) {
      invalidResponse()
    }
    return { name: entry.name, enabled: entry.enabled }
  })
}

export function createMcpJungleClient(
  options: McpJungleClientOptions = {},
): McpJungleClient {
  const fetchImpl = options.fetch ?? globalThis.fetch
  const baseUrl = new URL(options.baseUrl ?? DEFAULT_BASE_URL)
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  let nextInventoryRequest = 0
  let currentSnapshot: Snapshot | undefined

  if (!isLoopback(baseUrl)) {
    throw new Error("MCPJungle base URL must be loopback HTTP")
  }

  async function requestJson(
    path: string,
    signal: AbortSignal,
  ): Promise<unknown> {
    const timeout = AbortSignal.timeout(timeoutMs)
    const requestSignal = AbortSignal.any([signal, timeout])
    let response: Response

    try {
      response = await fetchImpl(new URL(path, baseUrl), {
        method: "GET",
        headers: { accept: "application/json" },
        redirect: "error",
        signal: requestSignal,
      })
    } catch {
      if (timeout.aborted && !signal.aborted) {
        throw new McpJungleRequestError("timeout")
      }
      throw new McpJungleRequestError("unavailable")
    }

    if (!response.ok) {
      throw new McpJungleRequestError(responseError(response.status))
    }

    try {
      return await response.json()
    } catch {
      throw new McpJungleRequestError("invalid_response")
    }
  }

  function healthStatus(value: unknown): RpcErrorCode | undefined {
    if (!isRecord(value) || value.status !== "ok") {
      return "invalid_response"
    }
    return undefined
  }

  function metadataVersion(
    value: unknown,
  ): { version: string } | { error: RpcErrorCode } {
    if (
      !isRecord(value) ||
      typeof value.version !== "string" ||
      !value.version
    ) {
      return { error: "invalid_response" }
    }
    return { version: value.version }
  }

  async function gateway(signal: AbortSignal): Promise<GatewayStatus> {
    const [health, metadata] = await Promise.allSettled([
      requestJson("/health", signal),
      requestJson("/metadata", signal),
    ])
    const result: GatewayStatus = { reachable: false }

    if (health.status === "fulfilled") {
      const error = healthStatus(health.value)
      if (error) result.statusError = error
      else result.reachable = true
    } else {
      result.statusError = requestError(health.reason)
    }

    if (metadata.status === "fulfilled") {
      const version = metadataVersion(metadata.value)
      if ("version" in version) result.version = version.version
      else result.versionError = version.error
    } else {
      result.versionError = requestError(metadata.reason)
    }

    return result
  }

  async function inventory(signal: AbortSignal): Promise<InventoryResult> {
    const request = ++nextInventoryRequest
    const [servers, group] = await Promise.allSettled([
      requestJson("/api/v0/servers", signal),
      requestJson("/api/v0/tool-groups/opencode", signal),
    ])

    if (servers.status === "rejected") {
      return { error: requestError(servers.reason) }
    }
    if (group.status === "rejected") {
      return { error: requestError(group.reason) }
    }

    let rows: ServerSummary[]
    try {
      const parsedServers = parseServers(servers.value)
      const members = parseGroupMembers(group.value)
      rows = parsedServers.map((server) => ({
        ...server,
        inOpencodeGroup: members.has(server.name),
      }))
    } catch (reason) {
      return { error: requestError(reason) }
    }

    if (request === nextInventoryRequest) {
      currentSnapshot = {
        servers: rows,
        serverNames: new Set(rows.map((server) => server.name)),
        groupMembers: new Set(
          rows.filter((server) => server.inOpencodeGroup).map((server) => server.name),
        ),
      }
    }

    return { servers: rows }
  }

  async function tools(server: string, signal: AbortSignal): Promise<ToolsResult> {
    if (!server) return { error: "invalid_response" }
    try {
      const value = await requestJson(
        `/api/v0/tools?server=${encodeURIComponent(server)}`,
        signal,
      )
      return { tools: parseTools(value) }
    } catch (reason) {
      return { error: requestError(reason) }
    }
  }

  async function ownerIndex(
    snapshot: Snapshot,
    signal: AbortSignal,
  ): Promise<ToolIndexEntry[]> {
    if (snapshot.ownerIndex) return snapshot.ownerIndex
    if (!snapshot.ownerIndexPromise) {
      const pending = requestJson("/api/v0/tools", signal)
        .then((value) => {
          const index = parseToolIndex(value)
          if (currentSnapshot === snapshot) snapshot.ownerIndex = index
          return index
        })
        .finally(() => {
          if (snapshot.ownerIndexPromise === pending) {
            snapshot.ownerIndexPromise = undefined
          }
        })
      snapshot.ownerIndexPromise = pending
    }
    return snapshot.ownerIndexPromise
  }

  async function ownerLookup(
    query: string,
    signal: AbortSignal,
  ): Promise<OwnerLookupResult> {
    const snapshot = currentSnapshot
    if (!snapshot) return { error: "no_snapshot" }
    const normalized = query.trim()
    if (!normalized) return { matches: [], total: 0 }

    let index: ToolIndexEntry[]
    try {
      index = await ownerIndex(snapshot, signal)
    } catch (reason) {
      return { error: requestError(reason) }
    }

    const result = findOwnerMatches(index, normalized)
    return {
      matches: result.matches.map((match) => ({
        ...match,
        inOpencodeGroup: snapshot.serverNames.has(match.ownerServer)
          ? snapshot.groupMembers.has(match.ownerServer)
          : null,
      })),
      total: result.total,
    }
  }

  return {
    gateway,
    inventory,
    tools,
    ownerLookup,
    dispose() {
      nextInventoryRequest += 1
      currentSnapshot = undefined
    },
  }
}