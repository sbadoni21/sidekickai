import type { QuestionCandidate } from "../../src/lib/meetingAI/types"

export const makeCandidate = (overrides: Partial<QuestionCandidate> = {}): QuestionCandidate => ({
  id: "q-1",
  question: "How would you reverse a linked list?",
  source: "interviewer",
  role: "developer",
  confidence: 0.8,
  contextWindow: "",
  detectedAt: 0,
  understanding: {
    problemStatement: "reverse a linked list",
    constraints: [],
    edgeCases: ["empty input"]
  },
  ...overrides
})
