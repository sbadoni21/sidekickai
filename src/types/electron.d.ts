type MeetingAudioSource = "user" | "interviewer"

/** Groq quota for one model (mirrors GroqRateLimitSnapshot in electron/LLMHelper.ts). */
export interface LlmRateLimitSnapshot {
  model: string
  requestsLimit: number | null
  requestsRemaining: number | null
  requestsResetAt: number | null
  tokensLimit: number | null
  tokensRemaining: number | null
  tokensResetAt: number | null
  rateLimitedAt: number | null
  updatedAt: number
}

interface MeetingNote {
  timestamp: number
  speaker: string
  type: string
  content: string
  tags: string[]
}

interface MeetingTranscript {
  timestamp: number
  text: string
  source?: MeetingAudioSource
}

interface MindMapNode {
  id: string
  label: string
  children?: MindMapNode[]
}

interface LiveTranscriptPayload {
  text: string
  source: MeetingAudioSource
}

interface MeetingSttStatus {
  provider: string | null
  providerChain: string[]
  providerIndex: number
  reconnectAttempts: number
  reconnectCount: number
  fallbackCount: number
  queueHighWaterMark: number
  droppedAudioChunks: number
  avgSttLatencyMs: number
}

type MeetingSttProvider = "auto" | "elevenlabs" | "google" | "groq" | "puter"

interface LlmModelOption {
  provider: "claude" | "groq"
  model: string
  label: string
  note: string
  /** False when that provider's API key is missing. */
  available: boolean
}

interface LlmModelOptionsResult {
  provider: "ollama" | "groq" | "claude"
  model: string
  options: LlmModelOption[]
}

interface MeetingStartOptions {
  sttProvider?: MeetingSttProvider
  sttProviderChain?: string[]
}

interface PuterTranscribeRequestPayload {
  requestId: string
  audioBase64: string
  mimeType: string
  source: MeetingAudioSource
}

interface Meeting {
  id: string
  title: string
  startTime: number
  endTime?: number
  isRecording: boolean
  isPaused: boolean
  notes: MeetingNote[]
  transcripts: MeetingTranscript[]
  analytics?: any
}

export interface ElectronAPI {
  updateContentDimensions: (dimensions: {
    width: number
    height: number
  }) => Promise<void>
  getScreenshots: () => Promise<Array<{ path: string; preview: string }>>
  deleteScreenshot: (path: string) => Promise<{ success: boolean; error?: string }>
  onScreenshotTaken: (callback: (data: { path: string; preview: string }) => void) => () => void
  onSolutionsReady: (callback: (solutions: string) => void) => () => void
  onResetView: (callback: () => void) => () => void
  onSolutionStart: (callback: () => void) => () => void
  onDebugStart: (callback: () => void) => () => void
  onDebugSuccess: (callback: (data: any) => void) => () => void
  onSolutionError: (callback: (error: string) => void) => () => void
  onProcessingNoScreenshots: (callback: () => void) => () => void
  onProblemExtracted: (callback: (data: any) => void) => () => void
  onSolutionSuccess: (callback: (data: any) => void) => () => void
  onUnauthorized: (callback: () => void) => () => void
  onDebugError: (callback: (error: string) => void) => () => void
  takeScreenshot: () => Promise<void>
  moveWindowLeft: () => Promise<void>
  moveWindowRight: () => Promise<void>
  moveWindowUp: () => Promise<void>
  moveWindowDown: () => Promise<void>
  resizeWindowBy: (payload: { deltaWidth: number; deltaHeight: number }) => Promise<void>
  setWindowCollapsed: (collapsed: boolean) => Promise<{ collapsed: boolean }>
  analyzeAudioFromBase64: (data: string, mimeType: string) => Promise<{ text: string; timestamp: number }>
  analyzeAudioFile: (path: string) => Promise<{ text: string; timestamp: number }>
  getCurrentLlmConfig: () => Promise<{ provider: "ollama" | "groq" | "claude"; model: string; isOllama: boolean }>
  getLlmModelOptions: () => Promise<LlmModelOptionsResult>
  setLlmModel: (provider: "claude" | "groq", model: string) => Promise<{ success: boolean; error?: string }>
  getAvailableOllamaModels: () => Promise<string[]>
  switchToOllama: (model?: string, url?: string) => Promise<{ success: boolean; error?: string }>
  switchToGroq: (apiKey?: string) => Promise<{ success: boolean; error?: string }>
  switchToGemini: (apiKey?: string) => Promise<{ success: boolean; error?: string }>
  testLlmConnection: () => Promise<{ success: boolean; error?: string }>
  getRuntimeSecretsStatus: () => Promise<{
    groqApiKeyConfigured: boolean
    elevenLabsApiKeyConfigured: boolean
  }>
  setRuntimeSecrets: (payload: {
    groqApiKey?: string
    elevenLabsApiKey?: string
  }) => Promise<{
    success: boolean
    status?: {
      groqApiKeyConfigured: boolean
      elevenLabsApiKeyConfigured: boolean
    }
    error?: string
  }>
  fetchUrlContent: (url: string) => Promise<{
    success: boolean
    url?: string
    title?: string
    content?: string
    truncated?: boolean
    source?: "direct" | "reader-proxy" | "browser-render" | "direct-lite"
    error?: string
  }>
  extractDocumentText: (filePath: string, fileName?: string) => Promise<{
    success: boolean
    content?: string
    error?: string
  }>
  extractDocumentTextFromUpload: (fileName: string, base64: string) => Promise<{
    success: boolean
    content?: string
    error?: string
  }>
  getIncognitoMode: () => Promise<{ enabled: boolean }>
  setIncognitoMode: (enabled: boolean) => Promise<{ success: boolean; enabled: boolean }>
  toggleIncognitoMode: () => Promise<{ success: boolean; enabled: boolean }>
  onIncognitoModeChanged: (callback: (enabled: boolean) => void) => () => void
  audio: {
    sendPCM: (buffer: ArrayBuffer, source?: MeetingAudioSource) => void
  }
  llmChatStream: (prompt: string, onDelta: (delta: string) => void) => Promise<string>
  getLlmRateLimits: () => Promise<LlmRateLimitSnapshot[]>
  onLlmRateLimits: (callback: (snapshots: LlmRateLimitSnapshot[]) => void) => () => void
  /** Fires when a rate-limited Groq model was swapped for another free one for a single request. */
  onLlmModelFallback: (callback: (payload: { from: string; to: string }) => void) => () => void
  vector: {
    status: () => { configured: boolean; missing: string[] }
    request: (
      operation: "upsert-data" | "delete" | "query-data",
      namespace: string,
      method: "POST" | "DELETE",
      body?: unknown
    ) => Promise<unknown>
  }
  meeting: {
    start: (
      title: string,
      sources?: MeetingAudioSource[],
      options?: MeetingStartOptions
    ) => Promise<{ success: boolean; meetingId?: string; provider?: string; error?: string }>
    pause: () => Promise<{ success: boolean; error?: string }>
    resume: () => Promise<{ success: boolean; error?: string }>
    stop: () => Promise<{ success: boolean; meeting?: Meeting; error?: string }>
    transcribeChunk: (audioBase64: string, mimeType: string, source?: MeetingAudioSource) => Promise<{ success: boolean; transcript?: string; error?: string }>
    respondPuterTranscribe: (
      requestId: string,
      payload: { success: boolean; transcript?: string; error?: string }
    ) => Promise<{ success: boolean; error?: string }>
    getCurrent: () => Promise<{ success: boolean; meeting?: Meeting; error?: string }>
    getSttStatus: () => Promise<{ success: boolean; status?: MeetingSttStatus; error?: string }>
    clearContext: () => Promise<{ success: boolean; meeting?: Meeting; error?: string }>
    updateAnalytics: (payload: Record<string, unknown>) => Promise<{ success: boolean; error?: string }>
    onMindMapUpdated: (callback: (mindMap: MindMapNode) => void) => () => void
    onNoteAdded: (callback: (note: MeetingNote) => void) => () => void
    onTranscriptAdded: (callback: (transcript: MeetingTranscript) => void) => () => void
    onTranscript: (callback: (payload: string | LiveTranscriptPayload) => void) => () => void
    onPartial: (callback: (payload: string | LiveTranscriptPayload) => void) => () => void
    onError: (callback: (payload: { source: MeetingAudioSource; message: string }) => void) => () => void
    onSttStatus: (callback: (payload: MeetingSttStatus & { event?: string; detail?: string }) => void) => () => void
    onPuterTranscribeRequest: (
      callback: (payload: PuterTranscribeRequestPayload) => void
    ) => () => void
  }
  quitApp: () => Promise<void>
  invoke: (channel: string, ...args: any[]) => Promise<any>
}

declare global {
  interface Window {
    electronAPI: ElectronAPI
  }
} 
