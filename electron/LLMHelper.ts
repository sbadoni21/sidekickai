import fs from "fs"
import { EventEmitter } from "events"
import Anthropic from "@anthropic-ai/sdk"

/** Latest Groq quota for one model, from the x-ratelimit-* response headers. */
export interface GroqRateLimitSnapshot {
  model: string
  /** Requests per day. */
  requestsLimit: number | null
  requestsRemaining: number | null
  requestsResetAt: number | null
  /** Tokens per minute. */
  tokensLimit: number | null
  tokensRemaining: number | null
  tokensResetAt: number | null
  /** Set when the last call was rejected for rate limiting. */
  rateLimitedAt: number | null
  updatedAt: number
}

const groqRateLimits = new Map<string, GroqRateLimitSnapshot>()
/** Emits "update" with GroqRateLimitSnapshot[] whenever a Groq response carries quota headers. */
export const groqRateLimitEvents = new EventEmitter()

export const getGroqRateLimits = (): GroqRateLimitSnapshot[] => Array.from(groqRateLimits.values())

/** Groq reset durations look like "577ms", "2.5s", "8m38.4s" or "1h2m3s". */
const parseGroqDurationMs = (value: string | null): number | null => {
  if (!value) return null
  const pattern = /([\d.]+)(ms|h|m|s)/g
  let total = 0
  let matched = false
  for (let match = pattern.exec(value); match; match = pattern.exec(value)) {
    const amount = Number(match[1])
    if (!Number.isFinite(amount)) continue
    matched = true
    total += amount * ({ ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const)[match[2] as "ms" | "s" | "m" | "h"]
  }
  return matched ? Math.ceil(total) : null
}

const parseHeaderInt = (value: string | null): number | null => {
  if (value === null || value.trim() === "") return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

const recordGroqRateLimit = (model: string, headers: Headers, rateLimited: boolean) => {
  const now = Date.now()
  const previous = groqRateLimits.get(model)
  const requestsResetMs = parseGroqDurationMs(headers.get("x-ratelimit-reset-requests"))
  const tokensResetMs = parseGroqDurationMs(headers.get("x-ratelimit-reset-tokens"))
  const snapshot: GroqRateLimitSnapshot = {
    model,
    requestsLimit: parseHeaderInt(headers.get("x-ratelimit-limit-requests")) ?? previous?.requestsLimit ?? null,
    requestsRemaining:
      parseHeaderInt(headers.get("x-ratelimit-remaining-requests")) ?? previous?.requestsRemaining ?? null,
    requestsResetAt: requestsResetMs !== null ? now + requestsResetMs : previous?.requestsResetAt ?? null,
    tokensLimit: parseHeaderInt(headers.get("x-ratelimit-limit-tokens")) ?? previous?.tokensLimit ?? null,
    tokensRemaining: parseHeaderInt(headers.get("x-ratelimit-remaining-tokens")) ?? previous?.tokensRemaining ?? null,
    tokensResetAt: tokensResetMs !== null ? now + tokensResetMs : previous?.tokensResetAt ?? null,
    rateLimitedAt: rateLimited ? now : previous?.rateLimitedAt ?? null,
    updatedAt: now
  }
  groqRateLimits.set(model, snapshot)
  groqRateLimitEvents.emit("update", getGroqRateLimits())
}
import { transcribeAudioBase64, transcribeAudioFile } from "./speechToText"

interface OllamaResponse {
  response: string
  done: boolean
}

interface GroqMessageContentPart {
  type: "text" | "image_url"
  text?: string
  image_url?: {
    url: string
  }
}

interface GroqMessage {
  role: "system" | "user" | "assistant"
  content: string | GroqMessageContentPart[]
}

interface GroqChatResponse {
  choices?: Array<{
    message?: {
      content?: string | null
    }
  }>
  error?: {
    message?: string
  }
}

const DEFAULT_GROQ_BASE_URL = "https://api.groq.com/openai/v1"
const DEFAULT_GROQ_TEXT_MODEL = "openai/gpt-oss-120b"
// llama-3.2-11b-vision-preview and Llama 4 Scout were retired by Groq; qwen3.8-27b accepts image input.
const DEFAULT_GROQ_VISION_MODEL = "qwen/qwen3.8-27b"

const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5"
// Models that accept server-side refusal fallbacks (`fallbacks: "default"`).
const CLAUDE_MODELS_WITH_FALLBACKS = new Set([
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
  "claude-fable-5-2",
  "claude-fable-5-1"
])

export interface ClaudeOptions {
  apiKey: string
  model?: string
}

type ClaudeEffort = "low" | "medium" | "high"

export type LlmProvider = "claude" | "groq"

export interface LlmModelOption {
  provider: LlmProvider
  model: string
  label: string
  note: string
}

/** Models offered in the meeting model picker. Groq entries are the free-tier chat models. */
export const LLM_MODEL_OPTIONS: LlmModelOption[] = [
  { provider: "claude", model: "claude-opus-5-5", label: "Claude Opus 5.5", note: "Best answers · paid" },
  { provider: "claude", model: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "Faster, half the price · paid" },
  { provider: "claude", model: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "Fastest, cheapest · paid" },
  { provider: "groq", model: "openai/gpt-oss-120b", label: "GPT-OSS 120B (Groq)", note: "Free · 8K tokens/min" },
  { provider: "groq", model: "openai/gpt-oss-20b", label: "GPT-OSS 20B (Groq)", note: "Free · smaller, 8K tokens/min" },
  { provider: "groq", model: "qwen/qwen3.8-27b", label: "Qwen 3.8 27B (Groq)", note: "Free · reads screenshots, 8K tokens/min" }
]

/** Free Groq text models, tried in this order when the chosen one is rate limited. */
const GROQ_FALLBACK_MODELS = LLM_MODEL_OPTIONS.filter((option) => option.provider === "groq").map(
  (option) => option.model
)

/** Emits "fallback" with { from, to } when a rate-limited Groq model was replaced for one request. */
export const llmFallbackEvents = new EventEmitter()

const isRateLimitError = (error: unknown): boolean =>
  error instanceof Anthropic.RateLimitError ||
  /rate limit|rate_limit|tokens per minute|requests per minute/i.test(String((error as Error)?.message ?? ""))

export class LLMHelper {
  private readonly systemPrompt = `You are an interview copilot optimized for live technical interviews.
Default behavior:
- Be concise, high-signal, and spoken-language friendly.
- Prioritize direct answers over long explanations.
- If technical, include approach, complexity, and one key edge case.
- Never output unnecessary markdown wrappers unless explicitly requested.
- If context is ambiguous, ask one short clarifying question or state the assumption clearly.
- Keep responses practical for immediate use during interviews.`
  private useOllama: boolean = false
  private ollamaModel: string = "llama3.2"
  private ollamaUrl: string = "http://localhost:11434"

  private groqApiKey: string = ""
  private groqModel: string = DEFAULT_GROQ_TEXT_MODEL
  private groqVisionModel: string = DEFAULT_GROQ_VISION_MODEL
  private groqBaseUrl: string = DEFAULT_GROQ_BASE_URL

  /** When set, all chat, solve, and vision calls go to Claude instead of Groq. */
  private claude: Anthropic | null = null
  private claudeModel: string = DEFAULT_CLAUDE_MODEL
  /** Which provider answers right now; switchable at runtime from the meeting model picker. */
  private activeProvider: LlmProvider = "groq"

  constructor(
    apiKey?: string,
    useOllama: boolean = false,
    ollamaModel?: string,
    ollamaUrl?: string,
    groqModel?: string,
    groqVisionModel?: string,
    groqBaseUrl?: string,
    claudeOptions?: ClaudeOptions
  ) {
    this.useOllama = useOllama

    if (useOllama) {
      this.ollamaUrl = ollamaUrl || "http://localhost:11434"
      this.ollamaModel = ollamaModel || "gemma:latest"
      console.log(`[LLMHelper] Using Ollama with model: ${this.ollamaModel}`)
      this.initializeOllamaModel()
      return
    }

    if (!apiKey && !claudeOptions?.apiKey) {
      throw new Error("Provide ANTHROPIC_API_KEY or GROQ_API_KEY")
    }

    this.groqApiKey = apiKey || ""
    this.groqModel = groqModel || DEFAULT_GROQ_TEXT_MODEL
    this.groqVisionModel = groqVisionModel || DEFAULT_GROQ_VISION_MODEL
    this.groqBaseUrl = groqBaseUrl || DEFAULT_GROQ_BASE_URL

    if (claudeOptions?.apiKey) {
      this.claude = new Anthropic({ apiKey: claudeOptions.apiKey })
      this.claudeModel = claudeOptions.model || DEFAULT_CLAUDE_MODEL
      this.activeProvider = "claude"
      console.log(`[LLMHelper] Using Claude (${this.claudeModel})`)
    } else {
      console.log(`[LLMHelper] Using Groq (${this.groqModel})`)
    }
  }

  /**
   * One Claude request. Always streams (avoids HTTP timeouts on long answers); onDelta gets
   * text fragments as they arrive. The SDK retries 429/5xx on its own.
   */
  private async callClaude(
    content: string | Anthropic.Beta.BetaContentBlockParam[],
    effort: ClaudeEffort,
    onDelta?: (delta: string) => void
  ): Promise<string> {
    if (!this.claude) throw new Error("Claude is not configured")
    const model = this.claudeModel

    const fallbackParams = CLAUDE_MODELS_WITH_FALLBACKS.has(model)
      ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
      : {}

    const stream = this.claude.beta.messages.stream({
      model,
      max_tokens: 64000,
      output_config: { effort },
      system: this.systemPrompt,
      messages: [{ role: "user", content }],
      ...fallbackParams
    })
    if (onDelta) stream.on("text", (text) => onDelta(text))

    let message: Anthropic.Beta.BetaMessage
    try {
      message = await stream.finalMessage()
    } catch (error) {
      // The SDK has already retried; say so plainly so the UI can offer another model.
      if (error instanceof Anthropic.RateLimitError) {
        throw new Error(`Rate limit reached for ${model} (Claude). Switch model or try again shortly.`)
      }
      throw error
    }
    if (message.stop_reason === "refusal") {
      throw new Error(`Claude declined this request${message.stop_details?.category ? ` (${message.stop_details.category})` : ""}`)
    }
    const text = message.content
      .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === "text")
      .map((block) => block.text)
      .join("")
    if (!text) throw new Error("Empty response from Claude")
    return text
  }

  private cleanJsonResponse(text: string): string {
    text = text.replace(/^```(?:json)?\n/, "").replace(/\n```$/, "")
    return text.trim()
  }

  private async readImageAsBase64(imagePath: string): Promise<string> {
    const imageData = await fs.promises.readFile(imagePath)
    return imageData.toString("base64")
  }

  private buildGroqHeaders(): Record<string, string> {
    if (!this.groqApiKey) {
      throw new Error("Groq API key is not configured")
    }
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${this.groqApiKey}`
    }
  }

  private isGroqRateLimit(status: number, message: string): boolean {
    return status === 429 || /rate limit|tokens per minute|requests per minute|try again in/i.test(message)
  }

  private parseGroqRetryAfterMs(message: string): number | null {
    const match = message.match(/try again in\s*([\d.]+)\s*(ms|s|sec|secs|second|seconds)/i)
    if (!match) return null

    const value = Number(match[1])
    if (!Number.isFinite(value) || value < 0) return null

    const unit = match[2].toLowerCase()
    if (unit === "ms") return Math.ceil(value)
    return Math.ceil(value * 1000)
  }

  private getGroqRetryDelayMs(message: string, attempt: number): number {
    const hintedDelayMs = this.parseGroqRetryAfterMs(message)
    const fallbackDelayMs = Math.min(8000, 500 * 2 ** attempt)
    const baseDelayMs = hintedDelayMs ?? fallbackDelayMs
    const jitterMs = 120 + Math.floor(Math.random() * 180)
    return Math.min(10000, baseDelayMs + jitterMs)
  }

  private async callGroq(
    messages: GroqMessage[],
    options?: {
      model?: string
      temperature?: number
      maxRetries?: number
    }
  ): Promise<string> {
    const model = options?.model || this.groqModel
    const temperature = options?.temperature ?? 0.3
    const maxRetries = Math.max(0, options?.maxRetries ?? 3)

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const response = await fetch(`${this.groqBaseUrl}/chat/completions`, {
        method: "POST",
        headers: this.buildGroqHeaders(),
        body: JSON.stringify({
          model,
          messages,
          temperature
        })
      })

      const body = (await response.json()) as GroqChatResponse
      if (!response.ok) {
        const message = body?.error?.message || `Groq API error: ${response.status}`
        recordGroqRateLimit(model, response.headers, this.isGroqRateLimit(response.status, message))
        if (/model.*(?:does not exist|do not have access|decommissioned|deprecated)/i.test(message)) {
          const hasImages = messages.some(({ content }) =>
            Array.isArray(content) && content.some((part) => part.type === "image_url")
          )
          const setting = hasImages ? "GROQ_VISION_MODEL" : "GROQ_MODEL"
          throw new Error(
            `${message} Set ${setting} in .env to a model available to your Groq project, then restart the app. See https://console.groq.com/docs/models.`
          )
        }
        if (attempt < maxRetries && this.isGroqRateLimit(response.status, message)) {
          const retryDelayMs = this.getGroqRetryDelayMs(message, attempt)
          console.warn(
            `[LLMHelper] Groq rate limit hit for ${model}. Retrying in ${retryDelayMs}ms (${attempt + 1}/${maxRetries + 1}).`
          )
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
          continue
        }
        throw new Error(message)
      }
      recordGroqRateLimit(model, response.headers, false)

      const content = body?.choices?.[0]?.message?.content
      if (!content) {
        throw new Error("Empty response from Groq")
      }

      return content
    }

    throw new Error(`Groq API error: exhausted retries for ${model}`)
  }

  /**
   * Same as callGroq but with `stream: true`: onDelta receives each content fragment as it
   * arrives (OpenAI-compatible SSE), so the UI can show the first words in a few hundred
   * ms instead of waiting for the whole completion. Resolves with the full text.
   */
  private async callGroqStream(
    messages: GroqMessage[],
    onDelta: (delta: string) => void,
    options?: { model?: string; temperature?: number; maxRetries?: number }
  ): Promise<string> {
    const model = options?.model || this.groqModel
    const temperature = options?.temperature ?? 0.3
    const maxRetries = Math.max(0, options?.maxRetries ?? 3)

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const response = await fetch(`${this.groqBaseUrl}/chat/completions`, {
        method: "POST",
        headers: this.buildGroqHeaders(),
        body: JSON.stringify({ model, messages, temperature, stream: true })
      })

      if (!response.ok || !response.body) {
        const body = (await response.json().catch((): null => null)) as GroqChatResponse | null
        const message = body?.error?.message || `Groq API error: ${response.status}`
        recordGroqRateLimit(model, response.headers, this.isGroqRateLimit(response.status, message))
        if (/model.*(?:does not exist|do not have access|decommissioned|deprecated)/i.test(message)) {
          throw new Error(
            `${message} Set GROQ_MODEL in .env to a model available to your Groq project, then restart the app. See https://console.groq.com/docs/models.`
          )
        }
        if (attempt < maxRetries && this.isGroqRateLimit(response.status, message)) {
          await new Promise((resolve) => setTimeout(resolve, this.getGroqRetryDelayMs(message, attempt)))
          continue
        }
        throw new Error(message)
      }
      recordGroqRateLimit(model, response.headers, false)

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffered = ""
      let full = ""
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffered += decoder.decode(value, { stream: true })
        // SSE events are separated by newlines; keep a trailing partial line for the next read.
        const lines = buffered.split("\n")
        buffered = lines.pop() ?? ""
        for (const rawLine of lines) {
          const line = rawLine.trim()
          if (!line.startsWith("data:")) continue
          const data = line.slice(5).trim()
          if (data === "[DONE]") continue
          try {
            const parsed = JSON.parse(data)
            const delta: string | undefined = parsed?.choices?.[0]?.delta?.content
            if (delta) {
              full += delta
              onDelta(delta)
            }
          } catch {
            // ignore keep-alive / malformed fragments
          }
        }
      }

      if (!full) throw new Error("Empty response from Groq")
      return full
    }

    throw new Error(`Groq API error: exhausted retries for ${model}`)
  }

  /**
   * Runs a Groq text request on the chosen model; if that model is rate limited, moves straight
   * on to the next free model (each has its own quota) instead of waiting. Only the last model
   * in the chain waits out its limit once. Streaming is safe to re-run: a rate-limit rejection
   * arrives before any text is sent.
   */
  private async withGroqFallback(
    run: (model: string, maxRetries: number) => Promise<string>
  ): Promise<string> {
    const primary = this.groqModel
    const chain = [primary, ...GROQ_FALLBACK_MODELS.filter((model) => model !== primary)]
    let lastError: unknown
    for (let index = 0; index < chain.length; index += 1) {
      const model = chain[index]
      try {
        const text = await run(model, index === chain.length - 1 ? 1 : 0)
        if (model !== primary) {
          llmFallbackEvents.emit("fallback", { from: primary, to: model })
        }
        return text
      } catch (error) {
        if (!isRateLimitError(error)) throw error
        lastError = error
        console.warn(`[LLMHelper] ${model} is rate limited; trying the next free Groq model.`)
      }
    }
    throw lastError
  }

  /** Streaming chat. Providers without streaming deliver the whole reply as one delta. */
  public async chatStream(message: string, onDelta: (delta: string) => void): Promise<string> {
    if (this.useOllama) {
      const text = await this.callOllama(message)
      onDelta(text)
      return text
    }
    if (this.isClaudeActive()) {
      // Live chat: low effort keeps time-to-first-word short.
      return this.callClaude(message, "low", onDelta)
    }
    return this.withGroqFallback((model, maxRetries) =>
      this.callGroqStream(
        [
          { role: "system", content: this.systemPrompt },
          { role: "user", content: message }
        ],
        onDelta,
        { model, maxRetries }
      )
    )
  }

  private async callGroqTextPrompt(prompt: string): Promise<string> {
    if (this.isClaudeActive()) {
      return this.callClaude(prompt, "medium")
    }
    return this.withGroqFallback((model, maxRetries) =>
      this.callGroq(
        [
          { role: "system", content: this.systemPrompt },
          { role: "user", content: prompt }
        ],
        { model, maxRetries }
      )
    )
  }

  private async callGroqVisionPrompt(prompt: string, imageBase64List: string[]): Promise<string> {
    if (imageBase64List.length === 0) {
      return this.callGroqTextPrompt(prompt)
    }

    if (this.isClaudeActive()) {
      const claudeContent: Anthropic.Beta.BetaContentBlockParam[] = imageBase64List.map((data) => ({
        type: "image",
        source: { type: "base64", media_type: "image/png", data }
      }))
      claudeContent.push({ type: "text", text: prompt })
      return this.callClaude(claudeContent, "medium")
    }

    const content: GroqMessageContentPart[] = [{ type: "text", text: prompt }]
    for (const imageBase64 of imageBase64List) {
      content.push({
        type: "image_url",
        image_url: {
          url: `data:image/png;base64,${imageBase64}`
        }
      })
    }

    return this.callGroq(
      [
        { role: "system", content: this.systemPrompt },
        { role: "user", content }
      ],
      { model: this.groqVisionModel }
    )
  }

  private async callOllama(prompt: string): Promise<string> {
    try {
      const response = await fetch(`${this.ollamaUrl}/api/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: this.ollamaModel,
          prompt,
          stream: false,
          options: {
            temperature: 0.7,
            top_p: 0.9
          }
        })
      })

      if (!response.ok) {
        throw new Error(`Ollama API error: ${response.status} ${response.statusText}`)
      }

      const data: OllamaResponse = await response.json()
      return data.response
    } catch (error: any) {
      console.error("[LLMHelper] Error calling Ollama:", error)
      throw new Error(
        `Failed to connect to Ollama: ${error.message}. Make sure Ollama is running on ${this.ollamaUrl}`
      )
    }
  }

  private async checkOllamaAvailable(): Promise<boolean> {
    try {
      const response = await fetch(`${this.ollamaUrl}/api/tags`)
      return response.ok
    } catch {
      return false
    }
  }

  private async initializeOllamaModel(): Promise<void> {
    try {
      const availableModels = await this.getOllamaModels()
      if (availableModels.length === 0) {
        console.warn("[LLMHelper] No Ollama models found")
        return
      }

      if (!availableModels.includes(this.ollamaModel)) {
        this.ollamaModel = availableModels[0]
        console.log(`[LLMHelper] Auto-selected first available model: ${this.ollamaModel}`)
      }

      await this.callOllama("Hello")
      console.log(`[LLMHelper] Successfully initialized with model: ${this.ollamaModel}`)
    } catch (error: any) {
      console.error(`[LLMHelper] Failed to initialize Ollama model: ${error.message}`)
      try {
        const models = await this.getOllamaModels()
        if (models.length > 0) {
          this.ollamaModel = models[0]
          console.log(`[LLMHelper] Fallback to: ${this.ollamaModel}`)
        }
      } catch (fallbackError: any) {
        console.error(`[LLMHelper] Fallback also failed: ${fallbackError.message}`)
      }
    }
  }

  public async extractProblemFromImages(imagePaths: string[]) {
    try {
      if (this.useOllama) {
        throw new Error("Image analysis is not supported in Ollama mode in this app.")
      }

      const imageBase64List = await Promise.all(imagePaths.map(path => this.readImageAsBase64(path)))
      const prompt = `Analyze these images and extract the following information in JSON format:
{
  "problem_statement": "A clear statement of the problem or situation depicted in the images.",
  "context": "Relevant background or context from the images.",
  "suggested_responses": ["First possible answer or action", "Second possible answer or action", "..."],
  "reasoning": "Explanation of why these suggestions are appropriate."
}
Important: Return ONLY the JSON object, without markdown formatting or code blocks.`

      const raw = await this.callGroqVisionPrompt(prompt, imageBase64List)
      return JSON.parse(this.cleanJsonResponse(raw))
    } catch (error) {
      console.error("Error extracting problem from images:", error)
      throw error
    }
  }

  public async generateSolution(problemInfo: any) {
    const prompt = `Given this problem or situation:
${JSON.stringify(problemInfo, null, 2)}

Please provide your response in the following JSON format:
{
  "solution": {
    "code": "The code or main answer here.",
    "problem_statement": "Restate the problem or situation.",
    "context": "Relevant background/context.",
    "suggested_responses": ["First possible answer or action", "Second possible answer or action", "..."],
    "reasoning": "Explanation of why these suggestions are appropriate."
  }
}
Important: Return ONLY the JSON object, without markdown formatting or code blocks.`

    console.log("[LLMHelper] Generating solution...")
    try {
      const raw = this.useOllama
        ? await this.callOllama(prompt)
        : await this.callGroqTextPrompt(prompt)
      const parsed = JSON.parse(this.cleanJsonResponse(raw))
      console.log("[LLMHelper] Parsed LLM response:", parsed)
      return parsed
    } catch (error) {
      console.error("[LLMHelper] Error in generateSolution:", error)
      throw error
    }
  }

  public async debugSolutionWithImages(problemInfo: any, currentCode: string, debugImagePaths: string[]) {
    try {
      if (this.useOllama) {
        throw new Error("Debug with images is not supported in Ollama mode in this app.")
      }

      const imageBase64List = await Promise.all(debugImagePaths.map(path => this.readImageAsBase64(path)))

      const prompt = `Given:
1. The original problem or situation: ${JSON.stringify(problemInfo, null, 2)}
2. The current response or approach: ${currentCode}
3. The debug information in the provided images

Please analyze the debug information and provide feedback in this JSON format:
{
  "solution": {
    "code": "The code or main answer here.",
    "problem_statement": "Restate the problem or situation.",
    "context": "Relevant background/context.",
    "suggested_responses": ["First possible answer or action", "Second possible answer or action", "..."],
    "reasoning": "Explanation of why these suggestions are appropriate."
  }
}
Important: Return ONLY the JSON object, without markdown formatting or code blocks.`

      const raw = await this.callGroqVisionPrompt(prompt, imageBase64List)
      const parsed = JSON.parse(this.cleanJsonResponse(raw))
      console.log("[LLMHelper] Parsed debug LLM response:", parsed)
      return parsed
    } catch (error) {
      console.error("Error debugging solution with images:", error)
      throw error
    }
  }

  public async analyzeAudioFile(audioPath: string) {
    try {
      const transcript = await transcribeAudioFile(audioPath)
      const prompt = `A user recorded audio that transcribed to:
"${transcript || "No speech detected"}"

Give a concise assistant response and suggest useful next actions in plain text.`
      const text = this.useOllama
        ? await this.callOllama(prompt)
        : await this.callGroqTextPrompt(prompt)
      return { text, timestamp: Date.now() }
    } catch (error) {
      console.error("Error analyzing audio file:", error)
      throw error
    }
  }

  public async analyzeAudioFromBase64(data: string, mimeType: string) {
    try {
      const transcript = await transcribeAudioBase64(data, mimeType)
      const prompt = `A user recorded audio that transcribed to:
"${transcript || "No speech detected"}"

Give a concise assistant response and suggest useful next actions in plain text.`
      const text = this.useOllama
        ? await this.callOllama(prompt)
        : await this.callGroqTextPrompt(prompt)
      return { text, timestamp: Date.now() }
    } catch (error) {
      console.error("Error analyzing audio from base64:", error)
      throw error
    }
  }

  public async analyzeImageFile(imagePath: string) {
    try {
      if (this.useOllama) {
        throw new Error("Inline image analysis is not supported in Ollama mode in this app.")
      }

      const stats = await fs.promises.stat(imagePath)
      const maxInlineBytes = 4_000_000
      if (stats.size > maxInlineBytes) {
        throw new Error(
          `[LLMHelper] Refusing to inline image ${imagePath} (${stats.size} bytes); exceeds ${maxInlineBytes} bytes.`
        )
      }

      const imageBase64 = await this.readImageAsBase64(imagePath)
      const prompt =
        "Describe the content of this image briefly and provide useful next-step suggestions. Keep it concise."
      const text = await this.callGroqVisionPrompt(prompt, [imageBase64])
      return { text, timestamp: Date.now() }
    } catch (error) {
      console.error("Error analyzing image file:", error)
      throw error
    }
  }

  public async chatWithGroq(message: string): Promise<string> {
    try {
      if (this.useOllama) {
        return this.callOllama(message)
      }
      return this.callGroqTextPrompt(message)
    } catch (error) {
      console.error("[LLMHelper] Error in chatWithGroq:", error)
      throw error
    }
  }

  // Backward-compatible alias for existing IPC/renderer calls.
  public async chatWithGemini(message: string): Promise<string> {
    return this.chatWithGroq(message)
  }

  public async chat(message: string): Promise<string> {
    return this.chatWithGroq(message)
  }

  public isUsingOllama(): boolean {
    return this.useOllama
  }

  public async getOllamaModels(): Promise<string[]> {
    // API-only mode: local model listing is intentionally disabled.
    return []
  }

  private isClaudeActive(): boolean {
    return this.activeProvider === "claude" && this.claude !== null
  }

  public getCurrentProvider(): "ollama" | "groq" | "claude" {
    if (this.useOllama) return "ollama"
    return this.isClaudeActive() ? "claude" : "groq"
  }

  public getCurrentModel(): string {
    if (this.useOllama) return this.ollamaModel
    return this.isClaudeActive() ? this.claudeModel : this.groqModel
  }

  /** Picker options, each marked with whether its provider has an API key configured. */
  public getModelOptions(): Array<LlmModelOption & { available: boolean }> {
    return LLM_MODEL_OPTIONS.map((option) => ({
      ...option,
      available: option.provider === "claude" ? this.claude !== null : Boolean(this.groqApiKey)
    }))
  }

  /** Switch the answering model at runtime; takes effect on the next request. */
  public setActiveModel(provider: LlmProvider, model: string): void {
    if (!LLM_MODEL_OPTIONS.some((option) => option.provider === provider && option.model === model)) {
      throw new Error(`Unknown model: ${provider}/${model}`)
    }
    if (provider === "claude") {
      if (!this.claude) throw new Error("Add ANTHROPIC_API_KEY to .env to use Claude models")
      this.claudeModel = model
    } else {
      if (!this.groqApiKey) throw new Error("Add GROQ_API_KEY to .env to use Groq models")
      this.groqModel = model
    }
    this.activeProvider = provider
    this.useOllama = false
    console.log(`[LLMHelper] Switched to ${provider} (${model})`)
  }

  public async switchToOllama(model?: string, url?: string): Promise<void> {
    throw new Error("Local model mode is disabled. Use cloud API provider.")
  }

  public async switchToGroq(
    apiKey?: string,
    model?: string,
    visionModel?: string
  ): Promise<void> {
    if (apiKey) {
      this.groqApiKey = apiKey
    }
    if (!this.groqApiKey) {
      throw new Error("No Groq API key provided and no existing Groq key configured")
    }

    if (model) {
      this.groqModel = model
    }
    if (visionModel) {
      this.groqVisionModel = visionModel
    }

    this.useOllama = false
    console.log(`[LLMHelper] Switched to Groq (${this.groqModel})`)
  }

  // Backward-compatible alias.
  public async switchToGemini(apiKey?: string): Promise<void> {
    await this.switchToGroq(apiKey)
  }

  public async testConnection(): Promise<{ success: boolean; error?: string }> {
    try {
      if (this.useOllama) {
        const available = await this.checkOllamaAvailable()
        if (!available) {
          return { success: false, error: `Ollama not available at ${this.ollamaUrl}` }
        }
        await this.callOllama("Hello")
        return { success: true }
      }

      await this.callGroqTextPrompt("Hello")
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  }
}
