import { describe, expect, it } from "vitest"
import type { ServerSummary } from "../src/rpc"
import {
  findOwnerMatches,
  groupMemberCount,
  ownerFromServer,
  visibleServers,
} from "../src/view-model"

const servers: ServerSummary[] = [
  {
    name: "beta",
    transport: "stdio",
    sessionMode: "stateful",
    enabled: false,
    inOpencodeGroup: false,
  },
  {
    name: "github",
    transport: "stdio",
    sessionMode: "stateless",
    enabled: true,
    inOpencodeGroup: true,
  },
  {
    name: "alpha",
    transport: "streamable_http",
    sessionMode: "stateless",
    enabled: true,
    inOpencodeGroup: true,
  },
]

describe("server view model", () => {
  it("sorts without mutating and filters case-insensitively by name", () => {
    const source = [...servers]
    const sorted = visibleServers(source, "")

    expect(sorted.map((server) => server.name)).toEqual([
      "alpha",
      "beta",
      "github",
    ])
    expect(source.map((server) => server.name)).toEqual([
      "beta",
      "github",
      "alpha",
    ])
    expect(visibleServers(source, "GIT").map((server) => server.name)).toEqual([
      "github",
    ])
    expect(visibleServers(source, "missing")).toEqual([])
    expect(groupMemberCount(source)).toBe(2)
  })
})

describe("owner view model", () => {
  it("splits only on the first separator and rejects malformed names", () => {
    expect(ownerFromServer("github__nested__tool")).toBe("github")
    expect(ownerFromServer("malformed")).toBeUndefined()
    expect(ownerFromServer("__missing_owner")).toBeUndefined()
    expect(ownerFromServer("missing_tool__")).toBeUndefined()
  })

  it("ranks exact matches first and caps rows while retaining the total", () => {
    const index = [
      { name: "github__create_repository", enabled: true },
      { name: "github__create_repository_extra", enabled: true },
      { name: "alpha__create_repository", enabled: false },
      { name: "malformed", enabled: true },
    ]
    const result = findOwnerMatches(index, "create_repository")

    expect(result.total).toBe(3)
    expect(result.matches.map((match) => match.name)).toEqual([
      "alpha__create_repository",
      "github__create_repository",
      "github__create_repository_extra",
    ])
    expect(
      findOwnerMatches(
        Array.from({ length: 60 }, (_, index) => ({
          name: `github__tool_${index}`,
          enabled: true,
        })),
        "tool",
      ),
    ).toMatchObject({ total: 60 })
    expect(
      findOwnerMatches(
        Array.from({ length: 60 }, (_, index) => ({
          name: `github__tool_${index}`,
          enabled: true,
        })),
        "tool",
      ).matches,
    ).toHaveLength(50)
  })
})
