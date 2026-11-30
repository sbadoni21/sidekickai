import { describe, expect, it } from "vitest"
import {
  buildHeuristicQuestionCandidate,
  buildQuestionUnderstanding,
  classifyQuestionIntentWithModel,
  getQuestionDetectionThreshold,
  getQuestionTokens,
  isLikelyInterviewQuestion,
  normalizeQuestionSignature
} from "../../src/lib/meetingAI/questionDetection"
import { makeCandidate } from "./helpers"

describe("normalizeQuestionSignature", () => {
  it("lowercases, strips punctuation and collapses whitespace", () => {
    expect(normalizeQuestionSignature("  What IS   a Closure?! ")).toBe("what is a closure")
  })
})

describe("getQuestionTokens", () => {
  it("drops stop words and short tokens", () => {
    expect(getQuestionTokens("How do you reverse a linked list in O(n)?")).toEqual(["reverse", "linked", "list"])
  })
})

describe("buildQuestionUnderstanding", () => {
  it("strips polite prefixes and trailing question marks", () => {
    const u = buildQuestionUnderstanding("Can you   reverse the array in place??", "")
    expect(u.problemStatement).toBe("reverse the array in place")
    expect(u.constraints).toContain("in place")
  })

  it("collects edge cases from the context", () => {
    const u = buildQuestionUnderstanding("Sort it", "the input may be empty and contain duplicate values")
    expect(u.edgeCases).toEqual(expect.arrayContaining(["empty", "duplicate"]))
  })

  it("falls back to role-specific default edge cases", () => {
    expect(buildQuestionUnderstanding("Sort it", "").edgeCases).toContain("empty input")
    expect(buildQuestionUnderstanding("Prioritise it", "", "product_manager").edgeCases).toContain(
      "stakeholder alignment"
    )
  })
})

describe("isLikelyInterviewQuestion", () => {
  it.each([
    "How would you reverse a linked list?",
    "Can you explain the difference between a process and a thread?",
    "Walk me through how you would design a rate limiter",
    "You are given an array of integers, find the longest increasing subsequence"
  ])("accepts real question: %s", (q) => {
    expect(isLikelyInterviewQuestion(q, 0.9)).toBe(true)
  })

  it.each(["okay", "yeah right", "sounds good, okay?", "thanks"])("rejects filler: %s", (q) => {
    expect(isLikelyInterviewQuestion(q, 0.9)).toBe(false)
  })

  it("rejects when confidence is below the threshold", () => {
    const q = "How would you reverse a linked list?"
    expect(isLikelyInterviewQuestion(q, getQuestionDetectionThreshold(q) - 0.01)).toBe(false)
  })
})

describe("getQuestionDetectionThreshold", () => {
  it("is lowest for problem statements and highest for no signal", () => {
    expect(getQuestionDetectionThreshold("You are given an array, find the max")).toBe(0.42)
    expect(getQuestionDetectionThreshold("blue sky today")).toBe(0.62)
  })

  it("uses product signals for the PM role", () => {
    expect(getQuestionDetectionThreshold("How would you prioritize the roadmap", "product_manager")).toBeLessThan(0.5)
  })
})

describe("buildHeuristicQuestionCandidate", () => {
  it("returns null for empty or filler transcripts", () => {
    expect(buildHeuristicQuestionCandidate("", "interviewer", "")).toBeNull()
    expect(buildHeuristicQuestionCandidate("okay cool", "interviewer", "")).toBeNull()
  })

  it("picks the question out of a chatty transcript", () => {
    const c = buildHeuristicQuestionCandidate(
      "Okay great, thanks for joining. So how would you detect a cycle in a linked list?",
      "interviewer",
      "ctx"
    )
    expect(c).not.toBeNull()
    expect(c!.question).toContain("cycle in a linked list")
    expect(c!.source).toBe("interviewer")
    expect(c!.contextWindow).toBe("ctx")
    expect(c!.confidence).toBeGreaterThan(0)
    expect(c!.confidence).toBeLessThanOrEqual(1)
  })

  it("detects PM questions in PM mode", () => {
    const c = buildHeuristicQuestionCandidate(
      "How would you improve retention for our onboarding funnel?",
      "interviewer",
      "",
      "product_manager"
    )
    expect(c?.role).toBe("product_manager")
  })
})

describe("classifyQuestionIntentWithModel", () => {
  const candidate = makeCandidate({ question: "write a function to reverse a linked list in python" })

  it("parses a fenced JSON response", async () => {
    const raw =
      '```json\n{"is_question":true,"confidence":0.93,"normalized_question":"Write a function to reverse a linked list in Python.","question_type":"coding","intent":"write_code","language_hint":"Python","framework_hint":"none","rationale":"asks for code","question_understanding":{"problem_statement":"reverse list","constraints":["O(1) space"],"edge_cases":[]}}\n```'
    const r = await classifyQuestionIntentWithModel(candidate, async () => raw)
    expect(r.isQuestion).toBe(true)
    expect(r.confidence).toBe(0.93)
    expect(r.intent).toBe("write_code")
    expect(r.languageHint).toBe("Python")
    expect(r.understanding.constraints).toEqual(["O(1) space"])
    // empty edge_cases from the model fall back to the heuristic ones
    expect(r.understanding.edgeCases).toEqual(candidate.understanding.edgeCases)
  })

  it("reads the snake_case question_understanding keys the prompt asks for", async () => {
    const r = await classifyQuestionIntentWithModel(candidate, async () =>
      JSON.stringify({
        is_question: true,
        confidence: 0.9,
        question_understanding: { problem_statement: "reverse a singly linked list", edge_cases: ["cycle"] }
      })
    )
    expect(r.understanding.problemStatement).toBe("reverse a singly linked list")
    expect(r.understanding.edgeCases).toEqual(["cycle"])
  })

  it("clamps out-of-range confidence and maps unknown intents to other", async () => {
    const r = await classifyQuestionIntentWithModel(candidate, async () =>
      JSON.stringify({ is_question: true, confidence: 7, intent: "dance" })
    )
    expect(r.confidence).toBe(1)
    expect(r.intent).toBe("other")
  })

  it("falls back to heuristics when the model returns garbage or throws", async () => {
    const r1 = await classifyQuestionIntentWithModel(candidate, async () => "not json at all")
    const r2 = await classifyQuestionIntentWithModel(candidate, async () => {
      throw new Error("network down")
    })
    for (const r of [r1, r2]) {
      expect(r.normalizedQuestion).toBe(candidate.question)
      expect(r.intent).toBe("write_code")
      expect(r.languageHint).toBe("Python")
    }
  })

  it("treats framework_hint 'none' as no framework", async () => {
    const r = await classifyQuestionIntentWithModel(candidate, async () =>
      JSON.stringify({ is_question: true, confidence: 0.9, framework_hint: "none" })
    )
    expect(r.frameworkHint).toBeUndefined()
  })

  it("keeps a Go language hint from the model", async () => {
    const r = await classifyQuestionIntentWithModel(candidate, async () =>
      JSON.stringify({ is_question: true, confidence: 0.9, language_hint: "Go" })
    )
    expect(r.languageHint).toBe("Go")
  })

  it("uses the PM prompt for product managers", async () => {
    let seen = ""
    await classifyQuestionIntentWithModel(makeCandidate({ role: "product_manager" }), async (p) => {
      seen = p
      return "{}"
    })
    expect(seen).toContain("Product Manager")
  })
})
