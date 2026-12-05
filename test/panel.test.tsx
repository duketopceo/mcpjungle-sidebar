import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type {
  Ui,
  UiButtonProps,
  UiTextInputProps,
} from "@opencode/plugin/gui"
import { Panel, type PanelRpc, type PanelUi } from "../src/panel"

afterEach(cleanup)

const loader = () => <span>Loading</span>

const ui = {
  Loader: loader,
  Button: (props: UiButtonProps) => (
    <button
      type="button"
      disabled={props.disabled || props.busy}
      onClick={(event) => props.onClick?.(event)}
    >
      {props.children}
    </button>
  ),
  TextInput: (props: UiTextInputProps) => (
    <label>
      {props.label}
      <input
        aria-label={props.label}
        type={props.type ?? "text"}
        value={props.value}
        placeholder={props.placeholder}
        onInput={(event) => props.onInput(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") props.onSubmit?.(props.value)
        }}
      />
    </label>
  ),
} as unknown as PanelUi

const gateway = { reachable: true, version: "v0.4.7-test" }
const servers = [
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
]

function renderPanel(
  rpc: Partial<PanelRpc>,
  visibility: () => boolean = () => true,
) {
  const defaults: PanelRpc = {
    gateway: vi.fn().mockResolvedValue(gateway),
    inventory: vi.fn().mockResolvedValue({ servers: [] }),
    tools: vi.fn().mockResolvedValue({ tools: [] }),
    ownerLookup: vi.fn().mockResolvedValue({ matches: [], total: 0 }),
  }
  return render(() => (
    <Panel
      rpc={{ ...defaults, ...rpc }}
      ui={ui as unknown as Ui}
      visibility={visibility}
    />
  ))
}

describe("MCPJungle panel", () => {
  it("renders gateway status and no server count before inventory loads", async () => {
    let resolveInventory: ((value: { servers: [] }) => void) | undefined
    renderPanel({
      inventory: () =>
        new Promise((resolve) => {
          resolveInventory = resolve
        }),
    })

    expect(screen.getByText("Checking gateway…")).toBeTruthy()
    expect(await screen.findByText("Gateway reachable")).toBeTruthy()
    expect(screen.getByText("v0.4.7-test")).toBeTruthy()
    expect(screen.getByText("Loading servers…")).toBeTruthy()

    resolveInventory?.({ servers: [] })
    expect(
      await screen.findByText("No servers are registered."),
    ).toBeTruthy()
  })

  it("shows unavailable state and retries both domains", async () => {
    const gateway = vi
      .fn()
      .mockResolvedValueOnce({ reachable: false, statusError: "unavailable" })
      .mockResolvedValueOnce({ reachable: true, version: "v0.4.7-test" })
    const inventory = vi
      .fn()
      .mockResolvedValueOnce({ error: "unavailable" })
      .mockResolvedValueOnce({ servers: [] })
    renderPanel({ gateway, inventory })

    expect(await screen.findByText("Gateway unavailable")).toBeTruthy()
    expect(await screen.findByText("Server inventory unavailable")).toBeTruthy()
    const retry = screen.getByRole("button", { name: "Retry" })
    await waitFor(() => expect(retry.hasAttribute("disabled")).toBe(false))
    await fireEvent.click(retry)

    expect(await screen.findByText("Gateway reachable")).toBeTruthy()
    expect(
      await screen.findByText("No servers are registered."),
    ).toBeTruthy()
    expect(gateway).toHaveBeenCalledTimes(2)
    expect(inventory).toHaveBeenCalledTimes(2)
  })

  it("does not render raw thrown errors", async () => {
    const gateway = vi.fn().mockRejectedValue(new Error("raw secret detail"))
    renderPanel({ gateway })

    expect(await screen.findByText("Gateway unavailable")).toBeTruthy()
    expect(screen.queryByText(/raw secret detail/)).toBeNull()
  })

  it("lists sorted servers and filters without fetching tools", async () => {
    const tools = vi.fn().mockResolvedValue({ tools: [] })
    const ownerLookup = vi.fn().mockResolvedValue({ matches: [], total: 0 })
    renderPanel({
      inventory: vi.fn().mockResolvedValue({ servers }),
      tools,
      ownerLookup,
    })

    expect(await screen.findByText("github")).toBeTruthy()
    expect(screen.getByText("beta")).toBeTruthy()
    expect(screen.getByText("in opencode")).toBeTruthy()
    expect(screen.getByText("not in opencode")).toBeTruthy()

    const search = screen.getByRole("searchbox", { name: "Search servers" })
    await fireEvent.input(search, { target: { value: "GIT" } })
    expect(screen.getByText("github")).toBeTruthy()
    expect(screen.queryByText("beta")).toBeNull()
    expect(screen.getByText(/1 shown/)).toBeTruthy()

    await fireEvent.input(search, { target: { value: "missing" } })
    expect(screen.getByText(/No servers match/)).toBeTruthy()
    expect(tools).not.toHaveBeenCalled()
    expect(ownerLookup).not.toHaveBeenCalled()
  })

  it("loads a server only on expansion and caches collapse/re-expand", async () => {
    const tools = vi.fn().mockResolvedValue({
      tools: [
        {
          name: "github__create_repository",
          description: "Create <img src=x onerror=alert(1)>",
          enabled: true,
        },
      ],
    })
    renderPanel({
      inventory: vi.fn().mockResolvedValue({ servers }),
      tools,
    })
    await screen.findByText("github")

    const disclosure = screen.getByRole("button", {
      name: "Show tools for github",
    })
    expect(disclosure.getAttribute("aria-expanded")).toBe("false")
    await fireEvent.click(disclosure)

    expect(await screen.findByText("github__create_repository")).toBeTruthy()
    expect(screen.getByText("Create <img src=x onerror=alert(1)>")).toBeTruthy()
    expect(document.querySelector("img")).toBeNull()
    expect(tools).toHaveBeenCalledTimes(1)
    expect(tools.mock.calls[0]?.[0]).toBe("github")
    expect(
      screen
        .getByRole("button", { name: "Hide tools for github" })
        .getAttribute("aria-expanded"),
    ).toBe("true")

    await fireEvent.click(
      screen.getByRole("button", { name: "Hide tools for github" }),
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Show tools for github" }),
    )
    expect(tools).toHaveBeenCalledTimes(1)
  })

  it("does not lookup from typing, and submits explicitly", async () => {
    const ownerLookup = vi.fn().mockResolvedValue({
      matches: [
        {
          name: "github__create_repository",
          enabled: true,
          ownerServer: "github",
          inOpencodeGroup: true,
        },
      ],
      total: 1,
    })
    renderPanel({
      inventory: vi.fn().mockResolvedValue({ servers }),
      ownerLookup,
    })
    await screen.findByText("github")

    const input = screen.getByRole("textbox", { name: "Tool name" })
    await fireEvent.input(input, { target: { value: "create_repository" } })
    expect(ownerLookup).not.toHaveBeenCalled()

    await fireEvent.click(screen.getByRole("button", { name: "Find owner" }))
    expect(await screen.findByText(/owner:\s*github/)).toBeTruthy()
    expect(screen.getByText(/1 match/)).toBeTruthy()
    expect(ownerLookup).toHaveBeenCalledTimes(1)
    expect(ownerLookup.mock.calls[0]?.[0]).toBe("create_repository")
  })

  it("refresh reloads expanded rows and clears owner results", async () => {
    const tools = vi.fn().mockResolvedValue({ tools: [] })
    const ownerLookup = vi.fn().mockResolvedValue({
      matches: [
        {
          name: "github__create_repository",
          enabled: true,
          ownerServer: "github",
          inOpencodeGroup: true,
        },
      ],
      total: 1,
    })
    const inventory = vi
      .fn()
      .mockResolvedValueOnce({ servers })
      .mockResolvedValueOnce({ servers: [servers[0]] })
    renderPanel({ inventory, tools, ownerLookup })
    await screen.findByText("github")

    await fireEvent.click(
      screen.getByRole("button", { name: "Show tools for github" }),
    )
    await waitFor(() => expect(tools).toHaveBeenCalledTimes(1))

    const input = screen.getByRole("textbox", { name: "Tool name" })
    await fireEvent.input(input, { target: { value: "create_repository" } })
    await fireEvent.click(screen.getByRole("button", { name: "Find owner" }))
    expect(await screen.findByText(/owner:\s*github/)).toBeTruthy()

    const refresh = await screen.findByRole("button", { name: "Refresh" })
    await waitFor(() => expect(refresh.hasAttribute("disabled")).toBe(false))
    await fireEvent.click(refresh)
    await waitFor(() => expect(inventory).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(tools).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByText("beta")).toBeNull())
    expect(screen.queryByText(/owner:\s*github/)).toBeNull()
    expect(ownerLookup).toHaveBeenCalledTimes(1)
  })

  it("refreshes on re-show without a timer or owner replay", async () => {
    const inventory = vi.fn().mockResolvedValue({ servers: [] })
    const ownerLookup = vi.fn().mockResolvedValue({ matches: [], total: 0 })
    const [visible, setVisible] = createSignal(true)
    const { unmount } = renderPanel({ inventory, ownerLookup }, visible)

    await waitFor(() => expect(inventory).toHaveBeenCalledTimes(1))
    setVisible(false)
    await Promise.resolve()
    setVisible(true)
    await waitFor(() => expect(inventory).toHaveBeenCalledTimes(2))
    expect(ownerLookup).not.toHaveBeenCalled()

    const start = Date.now()
    while (Date.now() - start < 20) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    expect(inventory).toHaveBeenCalledTimes(2)
    unmount()
  })
})