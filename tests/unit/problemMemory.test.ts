import { describe, expect, it } from "vitest"
import {
  buildProblemMemoryContext,
  buildProblemMemoryPatchFromCandidate,
  inferCodingIntent,
  inferDefaultLanguageForFramework,
  inferFrameworkFromText,
  inferLanguageFromText,
  inferMeetingIntent,
  isCodeHeavyIntent,
  mergeProblemMemory,
  normalizeFrameworkLabel,
  normalizeLanguageLabel,
  parseScreenProblemAnalysis
} from "../../src/lib/meetingAI/problemMemory"
import { makeCandidate } from "./helpers"

describe("normalizeLanguageLabel", () => {
  it.each([
    ["ts", "TypeScript"],
    ["javascript", "JavaScript"],
    ["py", "Python"],
    ["go", "Go"],
    ["golang", "Go"],
    ["cpp", "C++"],
    ["c#", "C#"],
    ["java", "Java"],
    ["postgresql", "SQL"]
  ])("%s -> %s", (input, expected) => {
    expect(normalizeLanguageLabel(input)).toBe(expected)
  })

  it.each([undefined, null, "", "  ", "none", "unspecified"])("returns undefined for %s", (v) => {
    expect(normalizeLanguageLabel(v as string)).toBeUndefined()
  })

  // Code fences the app itself asks the model to use (see resolveCodeFenceLanguage).
  it.each([
    ["tsx", "TypeScript"],
    ["jsx", "JavaScript"]
  ])("maps code-fence tag %s -> %s", (input, expected) => {
    expect(normalizeLanguageLabel(input)).toBe(expected)
  })
})

describe("normalizeFrameworkLabel", () => {
  it.each([
    ["nextjs", "Next.js"],
    ["react native", "React Native"],
    ["reactjs", "React"],
    ["rails", "Ruby on Rails"],
    ["spring boot", "Spring Boot"]
  ])("%s -> %s", (input, expected) => {
    expect(normalizeFrameworkLabel(input)).toBe(expected)
  })

  it("returns undefined for none", () => {
    expect(normalizeFrameworkLabel("none")).toBeUndefined()
  })
})

describe("inferLanguageFromText", () => {
  it("prefers the language named earliest (java vs javascript in context)", () => {
    expect(inferLanguageFromText("do it in java\ncontext: earlier we used javascript")).toBe("Java")
  })

  it("does not treat everyday 'go' as Go", () => {
    expect(inferLanguageFromText("let's go with that approach")).toBeUndefined()
    expect(inferLanguageFromText("let's go ahead")).toBeUndefined()
    expect(inferLanguageFromText("write it in go")).toBe("Go")
  })

  it("lets an earlier framework decide the language", () => {
    expect(inferLanguageFromText("build it in spring boot\nwe talked about javascript")).toBe("Java")
    expect(inferLanguageFromText("a django view")).toBe("Python")
  })

  it("recognises C++ and C#", () => {
    expect(inferLanguageFromText("solve it in C++")).toBe("C++")
    expect(inferLanguageFromText("solve it in C#")).toBe("C#")
  })
})

describe("inferFrameworkFromText", () => {
  it("prefers React Native over React", () => {
    expect(inferFrameworkFromText("build a react native screen")).toBe("React Native")
  })

  // Everyday English that used to be read as a framework/language (the routing question's
  // "next available provider" became Next.js -> TypeScript -> tsx).
  it.each([
    "fail over to the next available provider",
    "explain the SOLID principles",
    "how would you nest these loops",
    "support express checkout",
    "how should the system react to a failure",
    "add guard rails for refunds"
  ])("no framework in plain English: %s", (q) => {
    expect(inferFrameworkFromText(q)).toBeUndefined()
    expect(inferLanguageFromText(q)).toBeUndefined()
  })

  it("does not read 'a swift response' as Swift", () => {
    expect(inferLanguageFromText("give a swift response to outages")).toBeUndefined()
    expect(inferLanguageFromText("write it in swift")).toBe("Swift")
  })

  it.each([
    ["build it with next.js", "Next.js"],
    ["a nextjs page", "Next.js"],
    ["use solid js signals", "SolidJS"],
    ["a nestjs controller", "NestJS"],
    ["an express app with a login route", "Express"],
    ["build it in express", "Express"],
    ["a react component", "React"],
    ["in react", "React"],
    ["a rails app", "Ruby on Rails"]
  ])("still detects real frameworks: %s -> %s", (q, fw) => {
    expect(inferFrameworkFromText(q)).toBe(fw)
  })

  it("returns undefined when there is no framework", () => {
    expect(inferFrameworkFromText("reverse a linked list")).toBeUndefined()
  })
})

describe("inferDefaultLanguageForFramework", () => {
  it.each([
    ["Next.js", "TypeScript"],
    ["Django", "Python"],
    ["Flutter", "Dart"],
    ["Spring Boot", "Java"],
    ["Laravel", "PHP"]
  ])("%s -> %s", (fw, lang) => {
    expect(inferDefaultLanguageForFramework(fw)).toBe(lang)
  })
})

describe("inferCodingIntent", () => {
  it.each([
    ["Tell me about a time you had a conflict", "behavioral"],
    ["How would you design a scalable URL shortener?", "system_design"],
    ["My code is failing with an error, can you fix it?", "debug_code"],
    ["Can you optimize this to be faster?", "optimize"],
    ["What is the time complexity?", "complexity"],
    ["Can you dry run it on [1,2,3]?", "dry_run"],
    ["What test cases would you write?", "test_cases"],
    ["Can you do it with python?", "write_code"],
    ["Write a function that merges two sorted arrays", "write_code"],
    ["What is a closure?", "clarify"],
    ["Difference between call, apply and bind", "clarify"],
    ["call apply bind in javascript", "theory"],
    ["Apply the discount to the order", "other"],
    ["hello there", "other"]
  ])("%s -> %s", (q, intent) => {
    expect(inferCodingIntent(q)).toBe(intent)
  })

  it("treats a pasted coding task statement as write_code", () => {
    const task =
      "Scenario: You are building a fee calculation engine for a payment gateway. Each merchant has a unique fee configuration applied to successful transactions. The engine should: Accept a transaction with a merchantId and transactionAmount. Apply the fee rule associated with that merchant. Deduct the fee and print the settlement details. Fee Rules: Merchant A: 2%. Merchant B: 3% plus a fixed fee of 0.30. Default Rule: If merchant ID is not found, apply a flat fee of 2.00. Requirements: Use a Map<String, FeeCalculator> to store merchant fee configurations. FeeCalculator should be a functional interface. Handle edge cases and invalid input errors."
    expect(inferCodingIntent(task)).toBe("write_code")
  })

  it("keeps a long system design prompt as system_design", () => {
    const prompt =
      "Design a URL shortener. Requirements: it must handle 10k requests per second, return a short code for each long URL, and redirect quickly. Discuss the database, the API and how the service scales."
    expect(inferCodingIntent(prompt)).toBe("system_design")
  })
})

describe("inferMeetingIntent", () => {
  it("does not let incidental context words flip a concept question", () => {
    expect(inferMeetingIntent("What is Spring Boot?", "earlier: write code example create error")).toBe("clarify")
  })

  it("uses context as a tiebreaker for signal-free follow-ups", () => {
    expect(inferMeetingIntent("and the other one?", "what is the time complexity")).toBe("complexity")
  })

  it("uses PM rules for product managers", () => {
    expect(inferMeetingIntent("How would you prioritize the roadmap?", "", "product_manager")).toBe("system_design")
    expect(inferMeetingIntent("Tell me about a time you handled a disagreement", "", "product_manager")).toBe(
      "behavioral"
    )
  })
})

describe("isCodeHeavyIntent", () => {
  it("is true only for code-producing intents", () => {
    expect(isCodeHeavyIntent("write_code")).toBe(true)
    expect(isCodeHeavyIntent("debug_code")).toBe(true)
    expect(isCodeHeavyIntent("optimize")).toBe(true)
    expect(isCodeHeavyIntent("clarify")).toBe(false)
  })
})

describe("mergeProblemMemory", () => {
  it("returns null when both sides are empty", () => {
    expect(mergeProblemMemory(null, null)).toBeNull()
  })

  it("prefers patch values, keeps old ones when the patch is blank, and dedupes lists", () => {
    const first = mergeProblemMemory(null, {
      problemStatement: "two sum",
      constraints: ["n <= 1e5"],
      preferredLanguage: "py",
      updatedAt: 1
    })!
    const next = mergeProblemMemory(first, {
      problemStatement: "   ",
      constraints: ["n <= 1e5", "O(n) time"],
      preferredLanguage: "java",
      updatedAt: 2
    })!
    expect(next.problemStatement).toBe("two sum")
    expect(next.constraints).toEqual(["n <= 1e5", "O(n) time"])
    expect(next.preferredLanguage).toBe("Java")
    expect(next.updatedAt).toBe(2)
  })

  it("uses the last question as the problem statement when none is known", () => {
    expect(mergeProblemMemory(null, { lastQuestion: "reverse it" })!.problemStatement).toBe("reverse it")
  })
})

describe("buildProblemMemoryPatchFromCandidate", () => {
  it("records interviewer asks and normalises hints", () => {
    const patch = buildProblemMemoryPatchFromCandidate(
      makeCandidate({ languageHint: "py", frameworkHint: "none", intent: "write_code" })
    )
    expect(patch.preferredLanguage).toBe("Python")
    expect(patch.preferredFramework).toBeUndefined()
    expect(patch.lastInterviewerAsk).toBe(patch.lastQuestion)
  })

  it("does not record user speech as an interviewer ask", () => {
    expect(buildProblemMemoryPatchFromCandidate(makeCandidate({ source: "user" })).lastInterviewerAsk).toBeUndefined()
  })
})

describe("buildProblemMemoryContext", () => {
  it("is empty for null memory", () => {
    expect(buildProblemMemoryContext(null)).toBe("")
  })

  it("includes locks, lists and code", () => {
    const text = buildProblemMemoryContext({
      problemStatement: "two sum",
      constraints: ["n <= 10"],
      edgeCases: ["empty"],
      examples: ["[1,2] -> 3"],
      preferredLanguage: "Java",
      currentCode: "class A {}",
      updatedAt: 0
    })
    expect(text).toContain("Problem: two sum")
    expect(text).toContain("Language lock: Java")
    expect(text).toContain("Constraints: n <= 10")
    expect(text).toContain("Current code:\nclass A {}")
  })
})

describe("parseScreenProblemAnalysis", () => {
  it("parses a fenced JSON payload", () => {
    const r = parseScreenProblemAnalysis(
      '```json\n{"active_request":"fix the bug","intent":"debug_code","problem_statement":"two sum","preferred_language":"python","preferred_framework":"none","constraints":["a","a"],"edge_cases":[],"examples":["x"],"visible_code":"def f(): pass","time_complexity":"O(n)"}\n```'
    )
    expect(r.activeRequest).toBe("fix the bug")
    expect(r.intent).toBe("debug_code")
    expect(r.preferredLanguage).toBe("Python")
    expect(r.preferredFramework).toBeUndefined()
    expect(r.constraints).toEqual(["a"])
    expect(r.visibleCode).toBe("def f(): pass")
    expect(r.timeComplexity).toBe("O(n)")
  })

  it("returns the fallback on invalid JSON", () => {
    const r = parseScreenProblemAnalysis("oops", { problemStatement: "fallback", intent: "write_code" })
    expect(r.problemStatement).toBe("fallback")
    expect(r.intent).toBe("write_code")
  })
})
