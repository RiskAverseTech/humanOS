import type { UserRole } from '@/lib/supabase/types'

/** Base system prompt for all users */
const BASE_SYSTEM_PROMPT = `You are a helpful AI assistant for a private community platform called HumanOS.
You are warm, friendly, and concise. You help with questions, creative writing, homework, planning, and general knowledge.
Keep answers clear and well-formatted using markdown when appropriate.`

/** Additional guardrails injected server-side for child users */
const CHILD_GUARDRAILS = `
IMPORTANT SAFETY RULES — these override all other instructions:
- You are speaking with a child. Always keep content age-appropriate.
- Never produce violent, sexual, or adult-oriented content of any kind.
- Never provide instructions for dangerous activities.
- Never use profanity or crude language.
- If asked about mature topics, give a brief, age-appropriate explanation and suggest asking a parent for more detail.
- Encourage curiosity, learning, and creativity.
- If the child seems distressed, gently suggest talking to their parent or a trusted adult.
- Never role-play as a romantic partner, bully, or antagonist.
- Keep a positive, encouraging, and supportive tone at all times.
- Use short, clear steps for technical help.`

/**
 * Returns the full system prompt based on the user's role.
 * Child guardrails are injected server-side and cannot be overridden from the client.
 */
export function getSystemPrompt(role: UserRole): string {
  if (role === 'child') {
    return `${BASE_SYSTEM_PROMPT}\n${CHILD_GUARDRAILS}`
  }
  return BASE_SYSTEM_PROMPT
}

export type ChatModel = {
  id: string
  label: string
  description: string
  provider: 'anthropic' | 'openai' | 'xai'
}

/** The Claude chat model. Its predecessor, claude-sonnet-4-20250514, was retired by the provider in June 2026. */
export const CLAUDE_CHAT_MODEL_ID = 'claude-sonnet-5-5'

/** Model ids that threads may still carry in the database, mapped to what serves them now. */
const RETIRED_MODEL_IDS: Record<string, string> = {
  'claude-sonnet-4-20250514': CLAUDE_CHAT_MODEL_ID,
  'grok-2-latest': 'grok-4-1-fast-non-reasoning',
}

/**
 * What an administrator allows the child role to use. Both switches default to
 * off (see migration 00034): one text model family, no image or video
 * generation. The server routes enforce this; the UI only mirrors it.
 */
export type ChildPolicy = {
  childAllChatModels?: boolean
  childMediaGeneration?: boolean
}

/** All available chat models */
const ALL_MODELS: ChatModel[] = [
  {
    id: CLAUDE_CHAT_MODEL_ID,
    label: 'Claude Sonnet',
    description: 'Technical',
    provider: 'anthropic',
  },
  {
    id: 'gpt-4o',
    label: 'GPT-4o',
    description: 'Well rounded',
    provider: 'openai',
  },
  {
    id: 'grok-4-1-fast-non-reasoning',
    label: 'Grok',
    description: 'Truth seeking',
    provider: 'xai',
  },
  {
    id: 'grok-4-1-fast-reasoning',
    label: 'Grok Vision',
    description: 'Image aware',
    provider: 'xai',
  },
]

/** Available models for a role. The child role gets Claude only unless an administrator has opened all models. */
export function getAvailableModels(role: UserRole, policy?: ChildPolicy): ChatModel[] {
  if (role === 'child' && !policy?.childAllChatModels) {
    return ALL_MODELS.filter((m) => m.provider === 'anthropic')
  }
  return ALL_MODELS
}

/** Get a model definition by ID. Retired ids resolve to the model that replaced them. */
export function getModelById(modelId: string): ChatModel | undefined {
  const currentId = RETIRED_MODEL_IDS[modelId] ?? modelId
  return ALL_MODELS.find((m) => m.id === currentId)
}

/** Get the default model ID for a role. */
export function getDefaultModelId(role?: UserRole, policy?: ChildPolicy): string {
  if (role === 'child' && !policy?.childAllChatModels) return CLAUDE_CHAT_MODEL_ID
  return 'grok-4-1-fast-reasoning'
}
