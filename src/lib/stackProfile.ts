/**
 * The candidate's working stack: default language/framework for code answers, the tools they
 * use day to day, and a short description of a real project they can cite.
 *
 * This is guidance, not a rule. A language or tool the question names always wins; the
 * profile only fills the gap when the question leaves it open, and the project is cited
 * only where it genuinely fits.
 */

export interface StackProfile {
  enabled: boolean
  presetId: string
  /** Default language for code when the question does not name one. */
  language: string
  /** Default framework for code when the question does not name one. */
  framework: string
  /** Tools the candidate uses day to day (Kafka, Hibernate, Docker, ...). */
  tools: string[]
  /** Short, citable description of a real project built on this stack. */
  projectName: string
  projectContext: string
}

export interface StackPreset {
  id: string
  label: string
  profile: Omit<StackProfile, "enabled" | "presetId">
}

const PAYNET_DNQR_CONTEXT = `Payment service translating between Boost CPS (the central payment system) and PayNet's RPP network for DuitNow QR (DNQR) payments. Three jobs: translate, remember, recover.
- Money path: CPS calls POST /v1/dnqr/{uuid}/auth -> merchant looked up in merchant_mapping -> EMVCo DuitNow QR payload built tag by tag with CRC16-CCITT, rendered with ZXing -> every QR stored in qr_issue -> PayNet account enquiry (read-only) -> payment confirmed by PayNet callback OR by PendingPaymentPoller asking upstream -> CpsStatusNotifier tells CPS -> settlement event + daily settlement file.
- Transactional outbox: the state change and its event row (payment_event) are written in ONE PostgreSQL transaction; PaymentEventSweep publishes to Kafka afterwards. At-least-once delivery, consumers deduplicate. Sweep stops at the first failure to keep ordering.
- Recovery: six @Scheduled sweeps (outbox publish 10s, pending poller 30s, expiry 1m, CPS notification retry 1m, settlement emitter 1m, settlement file daily). Rule: acknowledge before marking delivered.
- Consistency: PaymentTransitions is the single state-transition table (no going backwards, expired cannot become paid, refund cannot apply twice); JPA @Version optimistic locking makes the losing writer in a race fail. Money as NUMERIC(38,2).
- Schema: Flyway owns migrations; Hibernate ddl-auto=validate only.
- Integration: PayNet behind a port (PaynetRppPort) with stub/live adapters (hexagonal style). Inbound PayNet calls verified by JWS signature (algorithm allow-list, certs by serial) before reading claims; other endpoints need a bearer token (ApiTokenFilter), auth on by default.
- Resilience: Resilience4j circuit breaker, OpenFeign clients, Redis cache. Failed CPS notifications are persisted and retried across restarts.
- Ops: Docker + docker compose (Postgres, Kafka, Redis, Flyway), JDK 21, Spring Profiles, Spring Vault for secrets, AWS MSK IAM auth for Kafka, Actuator health, Logbook HTTP logging.
- Testing: JUnit, spring-kafka-test, embedded Postgres (Zonky), WireMock.
- Known gaps (good interview talking points): no distributed scheduler lock yet (sweeps run in-process; duplicates are tolerated by at-least-once + @Version), live PayNet adapter pending sandbox credentials.`

export const STACK_PRESETS: StackPreset[] = [
  {
    id: "paynet-dnqr",
    label: "PayNet DNQR (Java / Spring Boot)",
    profile: {
      language: "Java",
      framework: "Spring Boot",
      tools: [
        "Spring Boot 3",
        "Kafka",
        "Hibernate / Spring Data JPA",
        "PostgreSQL",
        "Flyway",
        "Redis",
        "Docker",
        "Resilience4j",
        "OpenFeign",
        "MapStruct",
        "Lombok",
        "Spring Vault",
        "JUnit / WireMock"
      ],
      projectName: "PayNet DNQR payment manager",
      projectContext: PAYNET_DNQR_CONTEXT
    }
  },
  {
    id: "custom",
    label: "Custom",
    profile: {
      language: "",
      framework: "",
      tools: [],
      projectName: "",
      projectContext: ""
    }
  }
]

export const DEFAULT_STACK_PROFILE: StackProfile = {
  enabled: true,
  presetId: "paynet-dnqr",
  ...STACK_PRESETS[0].profile
}

const STORAGE_KEY_PREFIX = "cluely_stack_profile_v1_"

export const loadStackProfile = (userId: string | undefined): StackProfile => {
  if (!userId) return DEFAULT_STACK_PROFILE
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${userId}`)
    if (!raw) return DEFAULT_STACK_PROFILE
    const parsed = JSON.parse(raw) as Partial<StackProfile>
    return {
      ...DEFAULT_STACK_PROFILE,
      ...parsed,
      tools: Array.isArray(parsed.tools) ? parsed.tools.filter((t) => typeof t === "string") : DEFAULT_STACK_PROFILE.tools
    }
  } catch {
    return DEFAULT_STACK_PROFILE
  }
}

export const saveStackProfile = (userId: string | undefined, profile: StackProfile) => {
  if (!userId) return
  try {
    localStorage.setItem(`${STORAGE_KEY_PREFIX}${userId}`, JSON.stringify(profile))
  } catch {
    // Storage full or unavailable: the profile still applies for this session.
  }
}

export const applyStackPreset = (profile: StackProfile, presetId: string): StackProfile => {
  const preset = STACK_PRESETS.find((item) => item.id === presetId)
  if (!preset) return profile
  return { ...profile, presetId, ...preset.profile }
}

const clean = (value: string | undefined) => (value || "").replace(/\s+/g, " ").trim()

/** Default language for code, or undefined when the profile is off or empty. */
export const getStackLanguage = (profile: StackProfile | null | undefined): string | undefined =>
  profile?.enabled ? clean(profile.language) || undefined : undefined

/** Default framework for code, or undefined when the profile is off or empty. */
export const getStackFramework = (profile: StackProfile | null | undefined): string | undefined =>
  profile?.enabled ? clean(profile.framework) || undefined : undefined

/**
 * The prompt block. Worded as defaults plus judgement so the model does not shoehorn Kafka
 * into a binary-search question or refuse a Python request.
 */
export const buildStackContext = (profile: StackProfile | null | undefined): string => {
  if (!profile?.enabled) return ""
  const language = clean(profile.language)
  const framework = clean(profile.framework)
  const tools = profile.tools.map(clean).filter(Boolean)
  const projectName = clean(profile.projectName)
  const projectContext = (profile.projectContext || "").trim()
  if (!language && !framework && tools.length === 0 && !projectContext) return ""

  const lines = ["Candidate's working stack (defaults, not rules):"]
  if (language || framework) {
    lines.push(`- Default for code: ${[language, framework].filter(Boolean).join(" + ")}`)
  }
  if (tools.length > 0) lines.push(`- Uses daily: ${tools.join(", ")}`)
  if (projectContext) {
    lines.push(`- Real project they built${projectName ? ` (${projectName})` : ""}:`)
    lines.push(projectContext.slice(0, 2400))
  }
  lines.push(
    "How to use this:",
    "- If the question names a language, framework or tool, use exactly that, even if it differs from the defaults.",
    "- If it names none and code is needed, write the code in the default language using only its standard library, so it runs as-is in an online compiler. Do NOT put the default framework (annotations, DI, Spring, etc.) in the code; mention how it fits the framework in 1-3 lines of text after the code.",
    `- For design, architecture, reliability, 'how would you' and experience questions, ground the answer in these tools and, where it genuinely fits, cite the project in first person (\"In our ${projectName || "project"} we...\"). One concrete reference is enough.`,
    "- Do not force the stack or project into questions it does not fit (pure algorithms, concepts of other technologies, behavioural questions about something else)."
  )
  return lines.join("\n")
}
