import type { Accessor } from "solid-js"
import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from "solid-js"
import { usePanel, type Ui } from "@opencode/plugin/gui"
import type {
  GatewayStatus,
  InventoryResult,
  OwnerLookupResult,
  RpcErrorCode,
  ServerSummary,
  ToolsResult,
  ToolSummary,
} from "./rpc"
import {
  absoluteTime,
  errorLabel,
  groupMemberCount,
  sessionModeLabel,
  transportLabel,
  visibleServers,
} from "./view-model"
import styles from "./styles.css?inline"

export type PanelRpc = {
  gateway: (signal?: AbortSignal) => Promise<GatewayStatus>
  inventory: (signal?: AbortSignal) => Promise<InventoryResult>
  tools: (server: string, signal?: AbortSignal) => Promise<ToolsResult>
  ownerLookup: (
    query: string,
    signal?: AbortSignal,
  ) => Promise<OwnerLookupResult>
}

export type PanelUi = Pick<Ui, "Button" | "Loader" | "TextInput">

export type PanelProps = {
  rpc: PanelRpc
  ui: PanelUi
  visibility?: Accessor<boolean>
}

type GatewayState = {
  loading: boolean
  failed: boolean
  status?: GatewayStatus
}

type ToolRowState = {
  expanded: boolean
  epoch: number
  state: "idle" | "loading" | "ready" | "empty" | "error"
  tools: ToolSummary[]
  error?: RpcErrorCode
}

type LookupState = {
  state: "idle" | "loading" | "ready" | "empty" | "error"
  query: string
  matches: Extract<OwnerLookupResult, { matches: unknown }>["matches"]
  total: number
  error?: RpcErrorCode
}

function isServerList(
  result: InventoryResult,
): result is Extract<InventoryResult, { servers: ServerSummary[] }> {
  return "servers" in result && Array.isArray(result.servers)
}

function isToolList(
  result: ToolsResult,
): result is Extract<ToolsResult, { tools: ToolSummary[] }> {
  return "tools" in result && Array.isArray(result.tools)
}

function isOwnerResult(
  result: OwnerLookupResult,
): result is Extract<OwnerLookupResult, { matches: unknown[] }> {
  return "matches" in result && Array.isArray(result.matches)
}

export function Panel(props: PanelProps) {
  const Button = props.ui.Button
  const Loader = props.ui.Loader
  const TextInput = props.ui.TextInput

  const [gateway, setGateway] = createSignal<GatewayState>({
    loading: true,
    failed: false,
  })
  const [servers, setServers] = createSignal<ServerSummary[]>()
  const [inventoryLoading, setInventoryLoading] = createSignal(false)
  const [inventoryError, setInventoryError] = createSignal<RpcErrorCode>()
  const [lastSuccessAt, setLastSuccessAt] = createSignal<number>()
  const [refreshing, setRefreshing] = createSignal(false)
  const [query, setQuery] = createSignal("")
  const [toolRows, setToolRows] = createSignal<Record<string, ToolRowState>>({})
  const [ownerQuery, setOwnerQuery] = createSignal("")
  const [lookup, setLookup] = createSignal<LookupState>({
    state: "idle",
    query: "",
    matches: [],
    total: 0,
  })
  const [announcement, setAnnouncement] = createSignal("")
  const [alert, setAlert] = createSignal("")

  let refreshGeneration = 0
  let refreshController: AbortController | undefined
  let toolEpoch = 0
  let ownerGeneration = 0
  let completedRefresh = false
  const toolGenerations = new Map<string, number>()
  const toolControllers = new Map<string, AbortController>()
  const ownerControllers = new Set<AbortController>()

  const filteredServers = createMemo(() =>
    visibleServers(servers() ?? [], query()),
  )
  const memberTotal = createMemo(() => groupMemberCount(servers() ?? []))
  const gatewayUnavailable = () =>
    gateway().failed || gateway().status?.reachable === false
  const hasSnapshot = () => servers() !== undefined
  const stale = () => hasSnapshot() && inventoryError() !== undefined
  const showInitialError = () =>
    !hasSnapshot() && !inventoryLoading() && inventoryError() !== undefined
  const showInitialLoading = () => !hasSnapshot() && !showInitialError()
  const showErrorSummary = () =>
    gatewayUnavailable() || inventoryError() !== undefined

  function announce(message: string) {
    setAnnouncement(message)
  }

  function reportAlert(message: string) {
    setAlert(message)
  }

  function clearOwnerResults() {
    ownerGeneration += 1
    for (const controller of ownerControllers) controller.abort()
    ownerControllers.clear()
    setLookup({ state: "idle", query: "", matches: [], total: 0 })
  }

  function abortToolRequests() {
    for (const controller of toolControllers.values()) controller.abort()
    toolControllers.clear()
    toolGenerations.clear()
  }

  function invalidateSnapshotCaches() {
    toolEpoch += 1
    abortToolRequests()
    const available = new Set((servers() ?? []).map((server) => server.name))
    setToolRows((previous) => {
      const next: Record<string, ToolRowState> = {}
      for (const [name, row] of Object.entries(previous)) {
        if (!available.has(name) || !row.expanded) continue
        next[name] = {
          expanded: true,
          epoch: toolEpoch,
          state: "idle",
          tools: [],
        }
      }
      return next
    })
    clearOwnerResults()
  }

  function acceptSnapshot(nextServers: ServerSummary[]) {
    setServers(nextServers)
    setLastSuccessAt(Date.now())
    setInventoryError(undefined)
    invalidateSnapshotCaches()
  }

  async function loadTools(name: string, force = false) {
    const existing = toolRows()[name]
    if (
      !force &&
      existing?.epoch === toolEpoch &&
      (existing.state === "loading" ||
        existing.state === "ready" ||
        existing.state === "empty" ||
        existing.state === "error")
    ) {
      return
    }

    const generation = (toolGenerations.get(name) ?? 0) + 1
    const epoch = toolEpoch
    toolGenerations.set(name, generation)
    toolControllers.get(name)?.abort()
    const controller = new AbortController()
    toolControllers.set(name, controller)

    setToolRows((previous) => ({
      ...previous,
      [name]: {
        expanded: true,
        epoch,
        state: "loading",
        tools: [],
      },
    }))

    try {
      const result = await props.rpc.tools(name, controller.signal)
      if (
        toolGenerations.get(name) !== generation ||
        epoch !== toolEpoch ||
        controller.signal.aborted
      ) {
        return
      }
      if (isToolList(result)) {
        setToolRows((previous) => {
          const row = previous[name]
          if (!row) return previous
          return {
            ...previous,
            [name]: {
              ...row,
              state: result.tools.length ? "ready" : "empty",
              tools: result.tools,
              error: undefined,
            },
          }
        })
      } else {
        const error = result.error ?? "unavailable"
        setToolRows((previous) => {
          const row = previous[name]
          if (!row) return previous
          return {
            ...previous,
            [name]: { ...row, state: "error", tools: [], error },
          }
        })
        reportAlert(`Tools for ${name}: ${errorLabel(error)}`)
      }
    } catch {
      if (
        toolGenerations.get(name) !== generation ||
        controller.signal.aborted
      ) {
        return
      }
      setToolRows((previous) => {
        const row = previous[name]
        if (!row) return previous
        return {
          ...previous,
          [name]: {
            ...row,
            state: "error",
            tools: [],
            error: "unavailable",
          },
        }
      })
      reportAlert(`Tools for ${name}: ${errorLabel("unavailable")}`)
    } finally {
      if (toolControllers.get(name) === controller) {
        toolControllers.delete(name)
      }
    }
  }

  function toggleServer(name: string) {
    const row = toolRows()[name]
    if (row?.expanded) {
      setToolRows((previous) => ({
        ...previous,
        [name]: { ...row, expanded: false },
      }))
      return
    }

    if (row?.epoch === toolEpoch && row.state !== "idle") {
      setToolRows((previous) => ({
        ...previous,
        [name]: { ...row, expanded: true },
      }))
      if (row.state === "error") return
      if (row.state === "loading") return
      return
    }

    setToolRows((previous) => ({
      ...previous,
      [name]: {
        expanded: true,
        epoch: toolEpoch,
        state: "idle",
        tools: [],
      },
    }))
    void loadTools(name)
  }

  async function reloadExpandedTools() {
    const names = Object.entries(toolRows())
      .filter(([, row]) => row.expanded)
      .map(([name]) => name)
    await Promise.allSettled(names.map((name) => loadTools(name, true)))
  }

  async function refresh() {
    const generation = ++refreshGeneration
    refreshController?.abort()
    const controller = new AbortController()
    refreshController = controller
    setRefreshing(true)
    setGateway((previous) => ({ ...previous, loading: true, failed: false }))
    setInventoryLoading(true)

    const gatewayTask = props.rpc
      .gateway(controller.signal)
      .then((status) => {
        if (generation !== refreshGeneration) return
        setGateway({ loading: false, failed: false, status })
      })
      .catch(() => {
        if (
          generation !== refreshGeneration ||
          controller.signal.aborted
        ) {
          return
        }
        setGateway({ loading: false, failed: true })
      })

    const inventoryTask = props.rpc
      .inventory(controller.signal)
      .then((result) => {
        if (generation !== refreshGeneration) return
        if (isServerList(result)) {
          acceptSnapshot(result.servers)
          return
        }
        setInventoryError(result.error ?? "unavailable")
      })
      .catch(() => {
        if (
          generation !== refreshGeneration ||
          controller.signal.aborted
        ) {
          return
        }
        setInventoryError("unavailable")
      })
      .finally(() => {
        if (generation === refreshGeneration) setInventoryLoading(false)
      })

    await Promise.allSettled([gatewayTask, inventoryTask])
    if (generation !== refreshGeneration) return

    await reloadExpandedTools()
    if (generation !== refreshGeneration) return

    setRefreshing(false)
    const currentServers = servers()
    const failed = gatewayUnavailable()
      ? " Gateway unavailable."
      : inventoryError()
        ? ` ${errorLabel(inventoryError()!)}`
        : ""
    if (!completedRefresh) {
      completedRefresh = true
      if (currentServers) {
        announce(
          `Loaded ${currentServers.length} servers. ${memberTotal()} in the opencode group.`,
        )
      } else {
        announce("MCPJungle inventory failed to load.")
      }
    } else if (currentServers) {
      announce(
        `Refreshed ${currentServers.length} servers. ${memberTotal()} in the opencode group.`,
      )
    } else {
      announce("MCPJungle inventory refresh failed.")
    }
    if (failed) reportAlert(failed.trim())
    else setAlert("")
  }

  async function submitLookup(preferredQuery?: string) {
    const submitted =
      typeof preferredQuery === "string" ? preferredQuery : ownerQuery()
    const normalized = submitted.trim()
    if (!normalized) return

    const generation = ++ownerGeneration
    const controller = new AbortController()
    ownerControllers.add(controller)
    setLookup({
      state: "loading",
      query: normalized,
      matches: [],
      total: 0,
    })

    try {
      const result = await props.rpc.ownerLookup(normalized, controller.signal)
      if (generation !== ownerGeneration || controller.signal.aborted) return
      if (isOwnerResult(result)) {
        setLookup({
          state: result.total === 0 ? "empty" : "ready",
          query: normalized,
          matches: result.matches,
          total: result.total,
        })
        announce(
          result.total === 0
            ? `No tool owner matches for ${normalized}.`
            : `${result.total} tool owner matches for ${normalized}.`,
        )
      } else {
        const error = result.error ?? "unavailable"
        setLookup({
          state: "error",
          query: normalized,
          matches: [],
          total: 0,
          error,
        })
        reportAlert(`Tool owner lookup: ${errorLabel(error)}`)
      }
    } catch {
      if (generation !== ownerGeneration || controller.signal.aborted) return
      setLookup({
        state: "error",
        query: normalized,
        matches: [],
        total: 0,
        error: "unavailable",
      })
      reportAlert(`Tool owner lookup: ${errorLabel("unavailable")}`)
    } finally {
      ownerControllers.delete(controller)
    }
  }

  function updateSearch(value: string) {
    setQuery(value)
    if (!hasSnapshot()) return
    announce(
      `${filteredServers().length} of ${servers()!.length} servers match.`,
    )
  }

  const visible = props.visibility ?? usePanel().visible
  let wasVisible = false
  createEffect(() => {
    const isVisible = visible()
    if (isVisible && !wasVisible) void refresh()
    wasVisible = isVisible
  })

  onCleanup(() => {
    refreshGeneration += 1
    ownerGeneration += 1
    toolEpoch += 1
    refreshController?.abort()
    abortToolRequests()
    for (const controller of ownerControllers) controller.abort()
    ownerControllers.clear()
  })

  const actionLabel = () => {
    if (refreshing()) return "Refreshing…"
    return showErrorSummary() ? "Retry" : "Refresh"
  }

  return (
    <section
      class="mcp-panel"
      aria-label="MCPJungle"
      aria-busy={refreshing()}
    >
      <style>{styles}</style>
      <header class="mcp-header">
        <h2 class="mcp-title">MCPJungle</h2>
        <Button
          onClick={() => void refresh()}
          disabled={refreshing()}
          busy={refreshing()}
        >
          {actionLabel()}
        </Button>
      </header>

      <section
        class="mcp-gateway"
        aria-label="Gateway status"
        aria-busy={gateway().loading}
      >
        <Show when={gateway().loading && !gateway().status}>
          <Loader />
          <p class="mcp-status-line">Checking gateway…</p>
        </Show>
        <Show when={!gateway().loading || gateway().status}>
          <Show
            when={!gatewayUnavailable()}
            fallback={
              <>
                <p class="mcp-status-line mcp-error">Gateway unavailable</p>
                <p class="mcp-status-line mcp-muted">
                  {gateway().failed
                    ? errorLabel("unavailable")
                    : errorLabel(
                        gateway().status?.statusError ?? "unavailable",
                      )}
                </p>
              </>
            }
          >
            <p class="mcp-status-line">Gateway reachable</p>
            <p class="mcp-status-line mcp-muted">
              {gateway().status?.version ?? "Version unavailable"}
            </p>
          </Show>
        </Show>
      </section>

      <section class="mcp-inventory" aria-label="Server inventory">
        <Show when={showInitialLoading()}>
          <div class="mcp-loading" aria-busy="true">
            <Loader />
            <p class="mcp-status-line">Loading servers…</p>
          </div>
        </Show>

        <Show when={showInitialError()}>
          <div class="mcp-error-block">
            <p class="mcp-status-line mcp-error">Server inventory unavailable</p>
            <p class="mcp-status-line mcp-muted">
              {errorLabel(inventoryError() ?? "unavailable")}
            </p>
            <Button onClick={() => void refresh()}>Retry</Button>
          </div>
        </Show>

        <Show when={hasSnapshot()}>
          <div class="mcp-inventory-status" aria-busy={inventoryLoading()}>
            <Show when={inventoryError()}>
              <p class="mcp-status-line mcp-warning">
                {stale()
                  ? "Showing the last successful snapshot."
                  : "Server inventory unavailable."}{" "}
                {errorLabel(inventoryError()!)}
              </p>
            </Show>
            <TextInput
              type="search"
              label="Search servers"
              placeholder="Search servers by name"
              value={query()}
              onInput={updateSearch}
            />
            <p class="mcp-status-line mcp-muted">
              {servers()!.length} servers · {memberTotal()} in opencode ·
              {" "}
              {filteredServers().length} shown
            </p>
            <Show when={lastSuccessAt()}>
              <p class="mcp-status-line mcp-muted">
                Last successful refresh: {absoluteTime(lastSuccessAt()!)}
              </p>
            </Show>
          </div>

          <Show
            when={filteredServers().length > 0}
            fallback={
              <p class="mcp-status-line mcp-muted">
                {servers()!.length === 0
                  ? "No servers are registered."
                  : "No servers match this search."}
              </p>
            }
          >
            <ul class="mcp-server-list" aria-label="Registered servers">
              <For each={filteredServers()}>
                {(server) => {
                  const row = () => toolRows()[server.name]
                  const expanded = () => row()?.expanded === true
                  const buttonId = `mcpjungle-server-${encodeURIComponent(server.name)}`
                  const regionId = `mcpjungle-tools-${encodeURIComponent(server.name)}`
                  return (
                    <li class="mcp-server-row">
                      <button
                        id={buttonId}
                        type="button"
                        class="mcp-disclosure"
                        aria-expanded={expanded()}
                        aria-controls={regionId}
                        aria-label={`${expanded() ? "Hide" : "Show"} tools for ${server.name}`}
                        onClick={() => toggleServer(server.name)}
                      >
                        <span class="mcp-disclosure-mark" aria-hidden="true">
                          {expanded() ? "▾" : "▸"}
                        </span>
                        <span class="mcp-server-name">{server.name}</span>
                      </button>
                      <div class="mcp-server-meta">
                        <span>{transportLabel(server.transport)}</span>
                        <span>{sessionModeLabel(server.sessionMode)}</span>
                        <span>
                          {server.enabled ? "enabled" : "disabled"} registry
                          state
                        </span>
                        <span>
                          {server.inOpencodeGroup
                            ? "in opencode"
                            : "not in opencode"}
                        </span>
                      </div>
                      <Show when={expanded()}>
                        <div
                          id={regionId}
                          class="mcp-tools"
                          role="region"
                          aria-labelledby={buttonId}
                          aria-busy={row()?.state === "loading"}
                        >
                          <Show when={row()?.state === "loading"}>
                            <Loader size="small" />
                            <p class="mcp-status-line">Loading tools…</p>
                          </Show>
                          <Show when={row()?.state === "error"}>
                            <p class="mcp-status-line mcp-error">
                              {errorLabel(row()?.error ?? "unavailable")}
                            </p>
                            <Button
                              size="small"
                              onClick={() => void loadTools(server.name, true)}
                            >
                              Retry tools for {server.name}
                            </Button>
                          </Show>
                          <Show when={row()?.state === "empty"}>
                            <p class="mcp-status-line mcp-muted">
                              No tools are registered for this server.
                            </p>
                          </Show>
                          <Show when={row()?.state === "ready"}>
                            <ul class="mcp-tool-list" aria-label={`Tools for ${server.name}`}>
                              <For each={row()!.tools}>
                                {(tool) => (
                                  <li class="mcp-tool-row">
                                    <div class="mcp-tool-heading">
                                      <span class="mcp-tool-name">
                                        {tool.name}
                                      </span>
                                      <span>
                                        {tool.enabled ? "enabled" : "disabled"}
                                      </span>
                                    </div>
                                    <p class="mcp-tool-description">
                                      {tool.description || "No description provided."}
                                    </p>
                                  </li>
                                )}
                              </For>
                            </ul>
                          </Show>
                        </div>
                      </Show>
                    </li>
                  )
                }}
              </For>
            </ul>
          </Show>
        </Show>
      </section>

      <section
        class="mcp-owner-lookup"
        aria-label="Tool owner lookup"
        aria-busy={lookup().state === "loading"}
      >
        <h3 class="mcp-section-title">Find a tool owner</h3>
        <TextInput
          label="Tool name"
          placeholder="Enter a tool name"
          value={ownerQuery()}
          onInput={setOwnerQuery}
          onSubmit={() => void submitLookup()}
        />
        <div class="mcp-owner-actions">
          <Button
            onClick={() => void submitLookup()}
            disabled={!ownerQuery().trim()}
          >
            Find owner
          </Button>
          <Show when={lookup().state === "loading"}>
            <Loader size="small" />
          </Show>
        </div>
        <Show when={lookup().state === "error"}>
          <p class="mcp-status-line mcp-error">
            {errorLabel(lookup().error ?? "unavailable")}
          </p>
          <Button
            size="small"
            onClick={() => void submitLookup(lookup().query)}
          >
            Retry tool owner lookup
          </Button>
        </Show>
        <Show when={lookup().state === "empty"}>
          <p class="mcp-status-line mcp-muted">
            No tool owner matches for “{lookup().query}”.
          </p>
        </Show>
        <Show when={lookup().state === "ready"}>
          <p class="mcp-status-line mcp-muted">
            {lookup().total} matches for “{lookup().query}”
            <Show when={lookup().total > lookup().matches.length}>
              {". Showing the first "}
              {lookup().matches.length}{". Narrow your query."}
            </Show>
          </p>
          <ul class="mcp-owner-list" aria-label="Tool owner matches">
            <For each={lookup().matches}>
              {(match) => (
                <li class="mcp-owner-row">
                  <span class="mcp-tool-name">{match.name}</span>
                  <span>
                    owner: {match.ownerServer} ·
                    {match.enabled ? " enabled" : " disabled"} ·{" "}
                    {match.inOpencodeGroup === null
                      ? "opencode membership unknown"
                      : match.inOpencodeGroup
                        ? "in opencode"
                        : "not in opencode"}
                  </span>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </section>

      <p class="mcp-live-region" role="status" aria-live="polite" aria-atomic="true">
        {announcement()}
      </p>
      <p class="mcp-live-region" role="alert" aria-live="assertive" aria-atomic="true">
        {alert()}
      </p>
    </section>
  )
}