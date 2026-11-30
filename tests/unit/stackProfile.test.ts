import { beforeEach, describe, expect, it } from "vitest"
import {
  DEFAULT_STACK_PROFILE,
  applyStackPreset,
  buildStackContext,
  getStackFramework,
  getStackLanguage,
  loadStackProfile,
  saveStackProfile
} from "../../src/lib/stackProfile"

// Minimal in-memory localStorage for the node test environment.
const store = new Map<string, string>()
;(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear()
}

beforeEach(() => store.clear())

describe("load/save stack profile", () => {
  it("returns the default without a user or saved value", () => {
    expect(loadStackProfile(undefined)).toEqual(DEFAULT_STACK_PROFILE)
    expect(loadStackProfile("u1")).toEqual(DEFAULT_STACK_PROFILE)
  })

  it("round-trips per user", () => {
    saveStackProfile("u1", { ...DEFAULT_STACK_PROFILE, language: "Go" })
    expect(loadStackProfile("u1").language).toBe("Go")
    expect(loadStackProfile("u2").language).toBe("Java")
  })

  it("survives corrupt storage and drops non-string tools", () => {
    store.set("cluely_stack_profile_v1_u1", "{not json")
    expect(loadStackProfile("u1")).toEqual(DEFAULT_STACK_PROFILE)
    store.set("cluely_stack_profile_v1_u1", JSON.stringify({ tools: ["Kafka", 3, null] }))
    expect(loadStackProfile("u1").tools).toEqual(["Kafka"])
  })
})

describe("applyStackPreset", () => {
  it("ignores unknown presets", () => {
    expect(applyStackPreset(DEFAULT_STACK_PROFILE, "nope")).toBe(DEFAULT_STACK_PROFILE)
  })

  it("custom preset clears the stack but keeps enabled", () => {
    const p = applyStackPreset(DEFAULT_STACK_PROFILE, "custom")
    expect(p.presetId).toBe("custom")
    expect(p.language).toBe("")
    expect(p.enabled).toBe(true)
  })
})

describe("stack getters and context", () => {
  it("returns nothing when disabled", () => {
    const off = { ...DEFAULT_STACK_PROFILE, enabled: false }
    expect(getStackLanguage(off)).toBeUndefined()
    expect(getStackFramework(off)).toBeUndefined()
    expect(buildStackContext(off)).toBe("")
  })

  it("returns nothing for an empty custom profile", () => {
    expect(buildStackContext(applyStackPreset(DEFAULT_STACK_PROFILE, "custom"))).toBe("")
  })

  it("builds the default prompt block", () => {
    const text = buildStackContext(DEFAULT_STACK_PROFILE)
    expect(text).toContain("Default for code: Java + Spring Boot")
    expect(text).toContain("Kafka")
    expect(text).toContain("PayNet DNQR payment manager")
    expect(getStackLanguage(DEFAULT_STACK_PROFILE)).toBe("Java")
  })
})
