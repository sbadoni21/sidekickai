/**
 * Live smoke tests against real APIs. Run with: npm run test:live
 * Cost control: the pipeline runs on Groq (free tier). Claude gets ONE tiny Haiku call
 * (max_tokens 20, ~40 input tokens) just to prove the key and model id work.
 */
import fs from "fs"
import os from "os"
import path from "path"
import { execSync } from "child_process"
import { DEFAULT_STACK_PROFILE, buildStackContext } from "../../src/lib/stackProfile"
import { describe, expect, it } from "vitest"
import Anthropic from "@anthropic-ai/sdk"
import { buildHeuristicQuestionCandidate, classifyQuestionIntentWithModel } from "../../src/lib/meetingAI/questionDetection"
import { estimateAnswerQuality, generateFastDraftAnswer } from "../../src/lib/meetingAI/answerEngine"

const env: Record<string, string> = { ...(process.env as Record<string, string>) }
const envFile = path.resolve(__dirname, "../../.env")
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && !env[m[1]]) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "")
  }
}

const groq = async (prompt: string, maxTokens = 1500): Promise<string> => {
  const res = await fetch(`${env.GROQ_BASE_URL || "https://api.groq.com/openai/v1"}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.GROQ_API_KEY}` },
    body: JSON.stringify({
      model: env.GROQ_MODEL || "openai/gpt-oss-120b",
      messages: [{ role: "user", content: prompt }],
      temperature: 0.2,
      max_tokens: maxTokens
    })
  })
  const body = (await res.json()) as any
  if (!res.ok) throw new Error(`Groq ${res.status}: ${body?.error?.message}`)
  return body.choices?.[0]?.message?.content ?? ""
}

describe.skipIf(!env.GROQ_API_KEY)("Groq live pipeline", () => {
  it("detects, classifies and answers a coding question end to end", async () => {
    const candidate = buildHeuristicQuestionCandidate(
      "Alright, thanks. So can you write a function in Python that checks if a string is a palindrome?",
      "interviewer",
      ""
    )
    expect(candidate).not.toBeNull()

    // Fail loudly instead of letting the classifier's catch hide an API error.
    let classifierRaw = ""
    let classifierError: unknown
    const classification = await classifyQuestionIntentWithModel(candidate!, async (p) => {
      try {
        return (classifierRaw = await groq(p))
      } catch (e) {
        classifierError = e
        throw e
      }
    })
    expect(classifierError).toBeUndefined()
    console.log("[live] classifier raw:", classifierRaw.slice(0, 400))
    expect(classifierRaw.length).toBeGreaterThan(0)
    console.log("[live] classification:", JSON.stringify(classification))
    expect(classification.isQuestion).toBe(true)
    expect(classification.intent).toBe("write_code")
    expect(classification.languageHint).toBe("Python")

    const enriched = { ...candidate!, intent: classification.intent, languageHint: classification.languageHint }
    const draft = await generateFastDraftAnswer({
      candidate: enriched,
      candidateName: "Test",
      selectedFolderLabels: [],
      resourceContext: "",
      invokeLlm: (p) => groq(p, 2500)
    })
    console.log("[live] answer:\n" + draft.answer.slice(0, 600))
    expect(draft.answer).toMatch(/def\s+\w+/)
    const quality = estimateAnswerQuality(enriched, draft.answer)
    console.log("[live] heuristic quality:", quality)
    expect(quality.overall).toBeGreaterThan(0.4)
  })
})

const hasJavac = (() => {
  try {
    execSync("javac -version", { stdio: "ignore" })
    return true
  } catch {
    return false
  }
})()

describe.skipIf(!env.GROQ_API_KEY || !hasJavac)("Groq live: Java answer runs in an online compiler", () => {
  it("returns plain Java (no Spring) that compiles as Main.java and prints the expected output", async () => {
    const question = `Implement an intelligent routing system that fails over to the next available payment provider in the merchant's priority list.
Route to the first ONLINE provider; if all are OFFLINE print "Payment Service not available". Provider status can change in real time.
Status: RazerPay Offline, PayNet Online, Paydee Offline, Stripe Online.
Merchants: A [RazerPay, Paydee, PayNet], B [PayNet, Paydee, RazerPay], C [Paydee, PayNet, Stripe, RazerPay], D [Stripe, PayNet, RazerPay], F [Paydee, RazerPay].
Expected output:
Merchant A: Redirecting to PayNet
Merchant B: Redirecting to PayNet
Merchant C: Redirecting to PayNet
Merchant D: Redirecting to Stripe
Merchant F: Payment Service not available`
    const draft = await generateFastDraftAnswer({
      // Mirrors the app: stack profile language (Java), no framework because the question names none.
      candidate: makeLiveCandidate(question, { intent: "write_code", languageHint: "Java" }),
      candidateName: "Test",
      selectedFolderLabels: [],
      resourceContext: "",
      stackContext: buildStackContext(DEFAULT_STACK_PROFILE),
      invokeLlm: (p) => groq(p, 4000)
    })
    const code = draft.answer.match(/```(?:java)?\n([\s\S]+?)```/)?.[1]
    console.log("[live] java answer:\n" + draft.answer.slice(0, 2500))
    expect(code, "answer should contain a java code block").toBeTruthy()
    expect(code).not.toMatch(/org\.springframework|@Service|@Autowired|lombok/)

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "java-live-"))
    fs.writeFileSync(path.join(dir, "Main.java"), code!)
    execSync("javac --release 8 Main.java", { cwd: dir, stdio: "pipe" })
    const output = execSync("java Main", { cwd: dir, timeout: 10_000 }).toString()
    console.log("[live] program output:\n" + output)
    expect(output).toContain("Merchant A: Redirecting to PayNet")
    expect(output).toContain("Merchant D: Redirecting to Stripe")
    expect(output).toContain("Merchant F: Payment Service not available")
  })
})

function makeLiveCandidate(question: string, extra: Record<string, unknown>) {
  return {
    id: "live",
    question,
    source: "interviewer" as const,
    role: "developer" as const,
    confidence: 0.9,
    contextWindow: "",
    detectedAt: Date.now(),
    understanding: { problemStatement: question, constraints: [], edgeCases: [] },
    ...extra
  }
}

describe.skipIf(!env.ANTHROPIC_API_KEY)("Claude live (minimal tokens)", () => {
  it("answers a one-word prompt with Haiku", async () => {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY })
    const msg = await client.messages.create({
      model: "claude-haiku-5-5",
      max_tokens: 20,
      messages: [{ role: "user", content: "Reply with exactly the word: pong" }]
    })
    const text = msg.content.map((b: any) => (b.type === "text" ? b.text : "")).join("")
    console.log("[live] claude:", text, msg.usage)
    expect(text.toLowerCase()).toContain("pong")
  })
})
