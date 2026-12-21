import type { Content, FunctionDeclaration } from '@google/generative-ai'
import { z } from 'zod'
import {
  MATCHING_PROVIDER_TIMEOUT_MS,
  parseMatchingProviderObject,
  redactMatchingProviderInput,
} from './matching-provider-safety-guards'

export const DEFAULT_META_MODEL_BASE_URL = 'https://api.meta.ai/v1'
export const DEFAULT_MUSE_MODEL = 'muse-spark-1.3'

export interface MuseToolCallCandidate {
  name: string
  args: unknown
}

export interface MuseChatTurnResult {
  text: string
  calls: MuseToolCallCandidate[]
  model: string
}

interface OpenAiChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: Array<{
    id: string
    type: 'function'
    function: {
      name: string
      arguments: string
    }
  }>
  tool_call_id?: string
}

const museResponseChoiceSchema = z.object({
  message: z.object({
    content: z
      .union([
        z.string(),
        z.array(
          z.object({
            type: z.string().optional(),
            text: z.string().optional(),
          })
        ),
        z.null(),
      ])
      .optional(),
    tool_calls: z
      .array(
        z.object({
          id: z.string().optional(),
          type: z.string().optional(),
          function: z.object({
            name: z.string().min(1).max(120),
            arguments: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
          }),
        })
      )
      .optional(),
  }),
})

const museChatCompletionSchema = z.object({
  choices: z.array(museResponseChoiceSchema).min(1),
})

export function getMuseModelApiKey(): string | undefined {
  const key = process.env.META_MODEL_API_KEY?.trim()
  return key ? key : undefined
}

export function isMuseModelConfigured(): boolean {
  return Boolean(getMuseModelApiKey())
}

export function resolveMuseBaseUrl(): string {
  const raw = process.env.META_MODEL_BASE_URL?.trim() || DEFAULT_META_MODEL_BASE_URL
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error('Invalid META_MODEL_BASE_URL configuration')
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('META_MODEL_BASE_URL must use HTTPS')
  }
  if (parsed.username || parsed.password || parsed.search) {
    throw new Error('META_MODEL_BASE_URL must not contain credentials or query parameters')
  }
  return raw.replace(/\/+$/, '')
}

export function resolveMuseModelName(): string {
  return process.env.MUSE_MODEL?.trim() || DEFAULT_MUSE_MODEL
}

function normalizeSchemaNode(node: unknown): Record<string, unknown> {
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    return { type: 'object', properties: {} }
  }
  const src = node as Record<string, unknown>
  const out: Record<string, unknown> = {}

  for (const [key, value] of Object.entries(src)) {
    if (key === 'type' && typeof value === 'string') {
      out.type = value.toLowerCase()
    } else if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      const normalizedProps: Record<string, unknown> = {}
      for (const [propKey, propVal] of Object.entries(value as Record<string, unknown>)) {
        normalizedProps[propKey] = normalizeSchemaNode(propVal)
      }
      out.properties = normalizedProps
    } else if (key === 'items' && value && typeof value === 'object') {
      out.items = normalizeSchemaNode(value)
    } else {
      out[key] = value
    }
  }

  return out
}

export interface MuseGenericContent {
  role: string
  parts?: ReadonlyArray<Record<string, unknown>>
}

export interface MuseGenericDeclaration {
  name: string
  description?: string
  parameters?: unknown
}

export function convertGeminiDeclarationsToOpenAiTools(
  declarations: readonly (FunctionDeclaration | MuseGenericDeclaration)[]
): Array<{
  type: 'function'
  function: {
    name: string
    description?: string
    parameters: Record<string, unknown>
  }
}> {
  return declarations.map((decl) => ({
    type: 'function' as const,
    function: {
      name: decl.name,
      ...(decl.description ? { description: decl.description } : {}),
      parameters: decl.parameters
        ? normalizeSchemaNode(decl.parameters)
        : { type: 'object', properties: {} },
    },
  }))
}

export function convertGeminiContentsToOpenAiMessages(
  systemPrompt: string,
  contents: readonly (Content | MuseGenericContent)[]
): OpenAiChatMessage[] {
  const messages: OpenAiChatMessage[] = [
    {
      role: 'system',
      content: systemPrompt,
    },
  ]

  const pendingToolCallIds: string[] = []
  let callCounter = 0

  for (const entry of contents) {
    const rawParts = Array.isArray(entry.parts) ? (entry.parts as readonly unknown[]) : []
    const parts = rawParts.filter(
      (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object')
    )

    if (entry.role === 'user') {
      const fnResponses = parts.filter(
        (p) => Boolean(p && typeof p === 'object' && p.functionResponse && typeof p.functionResponse === 'object')
      )
      for (const part of fnResponses) {
        const fnResp = part.functionResponse as { response?: unknown }
        const id = pendingToolCallIds.shift() || `muse_call_fallback_${++callCounter}`
        messages.push({
          role: 'tool',
          tool_call_id: id,
          content: JSON.stringify(fnResp.response ?? {}),
        })
      }

      const text = parts
        .filter((p) => !p.thought && typeof p.text === 'string')
        .map((p) => String(p.text))
        .filter(Boolean)
        .join('\n')
      if (text) {
        messages.push({ role: 'user', content: text })
      }
      continue
    }

    if (entry.role === 'model') {
      const text = parts
        .filter((p) => !p.thought && typeof p.text === 'string')
        .map((p) => String(p.text))
        .filter(Boolean)
        .join('\n')

      const functionCalls = parts
        .filter((p) => Boolean(p && typeof p === 'object' && p.functionCall && typeof p.functionCall === 'object'))
        .map((p) => {
          const fc = p.functionCall as { name?: string; args?: unknown }
          const id = `muse_call_${++callCounter}`
          pendingToolCallIds.push(id)
          return {
            id,
            type: 'function' as const,
            function: {
              name: String(fc.name || ''),
              arguments: JSON.stringify(fc.args ?? {}),
            },
          }
        })

      if (functionCalls.length > 0) {
        messages.push({
          role: 'assistant',
          content: text || null,
          tool_calls: functionCalls,
        })
      } else if (text) {
        messages.push({
          role: 'assistant',
          content: text,
        })
      }
      continue
    }

    if (entry.role === 'function') {
      for (const part of parts) {
        if (part && typeof part === 'object' && part.functionResponse && typeof part.functionResponse === 'object') {
          const fnResp = part.functionResponse as { response?: unknown }
          const id = pendingToolCallIds.shift() || `muse_call_fallback_${++callCounter}`
          messages.push({
            role: 'tool',
            tool_call_id: id,
            content: JSON.stringify(fnResp.response ?? {}),
          })
        }
      }
    }
  }

  return messages
}

function parseRawToolArguments(raw: string | Record<string, unknown> | undefined): unknown {
  if (raw === undefined) return {}
  if (typeof raw !== 'string') return raw
  const trimmed = raw.trim()
  if (!trimmed) return {}
  try {
    return JSON.parse(trimmed)
  } catch {
    return { __invalidJsonArgs: true }
  }
}

function extractMessageText(
  content: string | Array<{ type?: string; text?: string }> | null | undefined
): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('\n')
  }
  return ''
}

export async function generateMuseChatTurn(params: {
  systemPrompt: string
  contents: readonly (Content | MuseGenericContent)[]
  functionDeclarations?: readonly (FunctionDeclaration | MuseGenericDeclaration)[]
  maxOutputTokens?: number
  timeoutMs?: number
}): Promise<MuseChatTurnResult> {
  const apiKey = getMuseModelApiKey()
  if (!apiKey) {
    throw new Error('META_MODEL_API_KEY is not configured')
  }

  const baseUrl = resolveMuseBaseUrl()
  const model = resolveMuseModelName()
  const timeoutMs = Math.max(1, params.timeoutMs ?? MATCHING_PROVIDER_TIMEOUT_MS)

  const messages = convertGeminiContentsToOpenAiMessages(params.systemPrompt, params.contents)
  const tools =
    params.functionDeclarations && params.functionDeclarations.length > 0
      ? convertGeminiDeclarationsToOpenAiTools(params.functionDeclarations)
      : undefined

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      ...(tools ? { tools, tool_choice: 'auto' } : {}),
      max_tokens: params.maxOutputTokens ?? 2048,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  })

  if (!response.ok) {
    throw new Error(`Muse API HTTP ${response.status}`)
  }

  const rawBody: unknown = await response.json()
  const parsed = museChatCompletionSchema.parse(rawBody)
  const message = parsed.choices[0].message

  const calls: MuseToolCallCandidate[] = (message.tool_calls ?? []).map((tc) => ({
    name: tc.function.name,
    args: parseRawToolArguments(tc.function.arguments),
  }))

  return {
    text: extractMessageText(message.content),
    calls,
    model,
  }
}

export async function analyzeRedactedTextWithMuseJson(
  prompt: string,
  options?: {
    knownIdentifiers?: unknown[]
    timeoutMs?: number
    maxOutputTokens?: number
  }
): Promise<Record<string, unknown>> {
  const safePrompt = redactMatchingProviderInput(prompt, options?.knownIdentifiers ?? [])
  const turn = await generateMuseChatTurn({
    systemPrompt: 'החזר אך ורק אובייקט JSON תקני ללא טקסט נוסף.',
    contents: [{ role: 'user', parts: [{ text: safePrompt }] }],
    maxOutputTokens: options?.maxOutputTokens ?? 1500,
    timeoutMs: options?.timeoutMs ?? MATCHING_PROVIDER_TIMEOUT_MS,
  })
  return parseMatchingProviderObject(turn.text)
}
