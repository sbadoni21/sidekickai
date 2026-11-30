import { describe, expect, it } from "vitest"
import {
  estimateAnswerQuality,
  extractStreamingAnswer,
  generateFastDraftAnswer,
  judgeAnswerQuality,
  parseAnswerEnvelope
} from "../../src/lib/meetingAI/answerEngine"
import { makeCandidate } from "./helpers"

describe("extractStreamingAnswer", () => {
  it("returns empty until the answer key arrives", () => {
    expect(extractStreamingAnswer('{"resp')).toBe("")
  })

  it("returns partial text while streaming", () => {
    expect(extractStreamingAnswer('{"answer": "Use a hash ma')).toBe("Use a hash ma")
  })

  it("decodes escapes and stops at the closing quote", () => {
    expect(extractStreamingAnswer('{"answer":"a\\nb \\"q\\" \\u0041","x":1}')).toBe('a\nb "q" A')
  })

  it("waits when an escape is split across chunks", () => {
    expect(extractStreamingAnswer('{"answer":"line\\')).toBe("line")
    expect(extractStreamingAnswer('{"answer":"x\\u00')).toBe("x")
  })
})

describe("parseAnswerEnvelope", () => {
  const candidate = makeCandidate({ intent: "clarify" })

  it("parses a full envelope", () => {
    const raw = JSON.stringify({
      answer: "A closure captures variables from its enclosing scope.",
      follow_ups: ["Example?", " ", 3],
      question_understanding: { problemStatement: "closures" },
      response_metadata: { intent: "clarify" }
    })
    const r = parseAnswerEnvelope(raw, candidate)
    expect(r.answer).toContain("closure captures")
    expect(r.followUps).toEqual(["Example?"])
    expect(r.understanding.problemStatement).toBe("closures")
    expect(r.metadata?.intent).toBe("clarify")
  })

  it("parses a fenced envelope", () => {
    const r = parseAnswerEnvelope('```json\n{"answer":"hi there"}\n```', candidate)
    expect(r.answer).toBe("hi there")
  })

  it("falls back to the raw text when the model ignores the JSON format", () => {
    const r = parseAnswerEnvelope("Just a plain answer.", candidate)
    expect(r.answer).toContain("Just a plain answer.")
    expect(r.followUps).toEqual([])
    expect(r.metadata?.intent).toBe("clarify")
  })

  it("does not report a code-fence tag as the answer language", () => {
    const raw = JSON.stringify({
      answer: "```tsx\nexport const Button = () => <button>Hi</button>\n```"
    })
    const r = parseAnswerEnvelope(raw, makeCandidate({ intent: "write_code", frameworkHint: "React", languageHint: "TypeScript" }))
    expect(r.metadata?.language).toBe("TypeScript")
  })
})

describe("estimateAnswerQuality", () => {
  it("scores within [0,1]", () => {
    const q = estimateAnswerQuality(candidateFor("clarify"), "Use a hash map to track seen values and return early.")
    for (const v of Object.values(q)) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(1)
    }
  })

  it("penalises a write_code answer with no code", () => {
    const q = estimateAnswerQuality(candidateFor("write_code"), "You would iterate and use a hash map to track values.")
    expect(q.overall).toBeLessThanOrEqual(0.38)
  })

  it("penalises an answer in the wrong language", () => {
    const q = estimateAnswerQuality(
      candidateFor("write_code", { languageHint: "Java" }),
      "```python\ndef two_sum(nums):\n    return []\n```"
    )
    expect(q.overall).toBeLessThanOrEqual(0.18)
  })

  it("does not penalise a correct Java answer", () => {
    const q = estimateAnswerQuality(
      candidateFor("write_code", { languageHint: "Java" }),
      "```java\nclass Solution {\n  int[] twoSum(int[] nums) { return new int[0]; }\n}\n```"
    )
    expect(q.overall).toBeGreaterThan(0.5)
  })

  // The app itself asks for ```tsx / ```jsx fences for React, so those must not count as a mismatch.
  it("does not penalise a React+TypeScript answer that uses the tsx fence the prompt asked for", () => {
    const q = estimateAnswerQuality(
      candidateFor("write_code", { languageHint: "TypeScript", frameworkHint: "React" }),
      "```tsx\nimport React, { useState } from 'react'\nexport function Counter() {\n  const [n, setN] = useState(0)\n  return <button onClick={() => setN(n + 1)}>{n}</button>\n}\n```"
    )
    expect(q.overall).toBeGreaterThan(0.5)
  })

  it("does not penalise a React+JavaScript answer that uses the jsx fence", () => {
    const q = estimateAnswerQuality(
      candidateFor("write_code", { languageHint: "JavaScript", frameworkHint: "React" }),
      "```jsx\nimport React, { useState } from 'react'\nexport function Counter() {\n  const [n, setN] = useState(0)\n  return <button onClick={() => setN(n + 1)}>{n}</button>\n}\n```"
    )
    expect(q.overall).toBeGreaterThan(0.5)
  })

  it("does not penalise a Vue answer that uses the html fence the prompt asked for", () => {
    const q = estimateAnswerQuality(
      candidateFor("write_code", { frameworkHint: "Vue" }),
      '```html\n<template>\n  <button @click="n++">{{ n }}</button>\n</template>\n<script setup>\nimport { ref } from "vue"\nconst n = ref(0)\n</script>\n```'
    )
    expect(q.overall).toBeGreaterThan(0.5)
  })

  it("does not treat a Spring mention in the text after plain Java code as using Spring", () => {
    const q = estimateAnswerQuality(
      candidateFor("write_code", { languageHint: "Java" }),
      "```java\npublic class Main {\n  public static void main(String[] args) { System.out.println(1); }\n}\n```\nIn Spring Boot this would be a @Service."
    )
    expect(q.overall).toBeGreaterThan(0.5)
    const r = parseAnswerEnvelope(
      JSON.stringify({ answer: "```java\nclass Main {}\n```\nIn Spring Boot this would be a @Service." }),
      candidateFor("write_code", { languageHint: "Java" })
    )
    expect(r.metadata?.framework).toBeUndefined()
  })

  it("penalises complexity questions that never mention complexity", () => {
    expect(estimateAnswerQuality(candidateFor("complexity"), "It is pretty fast in practice.").overall).toBeLessThanOrEqual(0.4)
  })
})

describe("judgeAnswerQuality", () => {
  it("uses the model scores when valid, clamped to [0,1]", async () => {
    const r = await judgeAnswerQuality({
      candidate: candidateFor("clarify"),
      answer: "x",
      invokeLlm: async () =>
        '{"quality":{"clarity":0.9,"correctness":2,"concision":-1,"relevance":0.5,"overall":0.7},"notes":"ok"}'
    })
    expect(r.quality).toEqual({ clarity: 0.9, correctness: 1, concision: 0, relevance: 0.5, overall: 0.7 })
    expect(r.notes).toBe("ok")
  })

  it("falls back to heuristics when the model fails", async () => {
    const r = await judgeAnswerQuality({
      candidate: candidateFor("clarify"),
      answer: "Use a hash map.",
      invokeLlm: async () => {
        throw new Error("boom")
      }
    })
    expect(r.quality.overall).toBeGreaterThan(0)
    expect(r.notes).toBeUndefined()
  })
})

describe("generateFastDraftAnswer", () => {
  it("builds a prompt with question, stack and resources, then parses the reply", async () => {
    let prompt = ""
    const r = await generateFastDraftAnswer({
      candidate: candidateFor("clarify", { question: "What is a closure in JavaScript?" }),
      candidateName: "Sam",
      selectedFolderLabels: ["Notes"],
      resourceContext: "RESOURCE_MARKER",
      stackContext: "STACK_MARKER",
      invokeLlm: async (p) => {
        prompt = p
        return '{"answer":"A closure is a function plus its lexical scope.","follow_ups":["Example?"]}'
      }
    })
    expect(prompt).toContain("What is a closure in JavaScript?")
    expect(prompt).toContain("RESOURCE_MARKER")
    expect(prompt).toContain("STACK_MARKER")
    expect(r.answer).toContain("lexical scope")
    expect(r.followUps).toEqual(["Example?"])
  })
})

describe("Java runnable-code rules", () => {
  const promptFor = async (extra: Record<string, unknown>) => {
    let prompt = ""
    await generateFastDraftAnswer({
      candidate: candidateFor("write_code", { question: "Implement provider failover routing", ...extra }),
      candidateName: "Sam",
      selectedFolderLabels: [],
      resourceContext: "",
      invokeLlm: async (p) => {
        prompt = p
        return '{"answer":"x"}'
      }
    })
    return prompt
  }

  it("asks for a public class Main with a main method for Java", async () => {
    const prompt = await promptFor({ languageHint: "Java" })
    expect(prompt).toContain("named exactly `Main`")
    expect(prompt).toContain("public static void main")
  })

  it("forbids framework code and moves framework notes to text", async () => {
    const prompt = await promptFor({ languageHint: "Java" })
    expect(prompt).toContain("CODE MUST RUN AS-IS")
    expect(prompt).toContain("@Service")
    expect(prompt).toContain("TEXT after the code")
  })

  it("uses a framework only when the question names it", async () => {
    const prompt = await promptFor({ languageHint: "Java", frameworkHint: "Spring Boot" })
    expect(prompt).toContain("explicitly asks for Spring Boot")
  })

  it("adds Python-specific rules, not Java ones, for Python", async () => {
    const prompt = await promptFor({ languageHint: "Python" })
    expect(prompt).not.toContain("named exactly `Main`")
    expect(prompt).toContain('if __name__ == \\"__main__\\"'.replace(/\\/g, ""))
  })

  it("applies the rules to code in non-code intents too", async () => {
    let prompt = ""
    await generateFastDraftAnswer({
      candidate: candidateFor("other", { question: "routing scenario", languageHint: "Java" }),
      candidateName: "Sam",
      selectedFolderLabels: [],
      resourceContext: "",
      invokeLlm: async (p) => {
        prompt = p
        return '{"answer":"x"}'
      }
    })
    expect(prompt).toContain("If you include code: CODE MUST RUN AS-IS")
  })
})

function candidateFor(intent: any, extra: Record<string, unknown> = {}) {
  return makeCandidate({ intent, ...extra })
}
