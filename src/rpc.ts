import { Rpc } from "@opencode/plugin/rpc"

export const RPC_ERROR_CODES = [
  "unavailable",
  "timeout",
  "invalid_response",
  "http_error",
  "auth_required",
  "no_snapshot",
] as const

export type RpcErrorCode = (typeof RPC_ERROR_CODES)[number]

export type GatewayStatus = {
  reachable: boolean
  version?: string
  statusError?: RpcErrorCode
  versionError?: RpcErrorCode
}

export type ServerSummary = {
  name: string
  transport: string
  sessionMode: string
  enabled: boolean
  inOpencodeGroup: boolean
}

export type ToolSummary = {
  name: string
  description: string
  enabled: boolean
}

export type OwnerMatch = {
  name: string
  enabled: boolean
  ownerServer: string
  inOpencodeGroup: boolean | null
}

export type InventoryResult =
  | { servers: ServerSummary[]; error?: never }
  | { servers?: never; error: RpcErrorCode }

export type ToolsResult =
  | { tools: ToolSummary[]; error?: never }
  | { tools?: never; error: RpcErrorCode }

export type OwnerLookupResult =
  | { matches: OwnerMatch[]; total: number; error?: never }
  | { matches?: never; total?: never; error: RpcErrorCode }

const emptyInput = {
  type: "object",
  additionalProperties: false,
} as const

const gatewayStatusSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    reachable: { type: "boolean" },
    version: { type: "string" },
    statusError: { type: "string", enum: RPC_ERROR_CODES },
    versionError: { type: "string", enum: RPC_ERROR_CODES },
  },
  required: ["reachable"],
} as const

const serverSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    name: { type: "string" },
    transport: { type: "string" },
    sessionMode: { type: "string" },
    enabled: { type: "boolean" },
    inOpencodeGroup: { type: "boolean" },
  },
  required: ["name", "transport", "sessionMode", "enabled", "inOpencodeGroup"],
} as const

const toolSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    name: { type: "string" },
    description: { type: "string" },
    enabled: { type: "boolean" },
  },
  required: ["name", "description", "enabled"],
} as const

const ownerMatchSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    name: { type: "string" },
    enabled: { type: "boolean" },
    ownerServer: { type: "string" },
    inOpencodeGroup: {
      anyOf: [{ type: "boolean" }, { type: "null" }],
    },
  },
  required: ["name", "enabled", "ownerServer", "inOpencodeGroup"],
} as const

const inventoryResultSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    servers: { type: "array", items: serverSchema },
    error: { type: "string", enum: RPC_ERROR_CODES },
  },
} as const

const toolsResultSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    tools: { type: "array", items: toolSchema },
    error: { type: "string", enum: RPC_ERROR_CODES },
  },
} as const

const lookupResultSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    matches: { type: "array", maxItems: 50, items: ownerMatchSchema },
    total: { type: "integer", minimum: 0 },
    error: { type: "string", enum: RPC_ERROR_CODES },
  },
} as const

const serverInput = {
  type: "object",
  additionalProperties: false,
  properties: {
    server: { type: "string", minLength: 1 },
  },
  required: ["server"],
} as const

const lookupInput = {
  type: "object",
  additionalProperties: false,
  properties: {
    query: { type: "string", minLength: 1 },
  },
  required: ["query"],
} as const

export const SidebarRpc = Rpc.define({
  id: "mcpjungle-sidebar",
  methods: {
    gateway: {
      input: emptyInput,
      output: gatewayStatusSchema,
    },
    inventory: {
      input: emptyInput,
      output: inventoryResultSchema,
    },
    tools: {
      input: serverInput,
      output: toolsResultSchema,
    },
    ownerLookup: {
      input: lookupInput,
      output: lookupResultSchema,
    },
  },
  events: {},
})