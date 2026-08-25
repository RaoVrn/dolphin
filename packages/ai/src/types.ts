import type { MessageChannel } from '@dolphin/shared'

/** Person context handed to the AI provider for message personalization. */
export interface MessagePersonContext {
  fullName: string
  headline?: string | null
  company?: string | null
  title?: string | null
  location?: string | null
  technologies?: string[] | null
}

export interface GenerateMessageInput {
  person: MessagePersonContext
  channel: MessageChannel
  /** The sender, so the message can be written in their voice. */
  sender?: {
    name?: string | null
    headline?: string | null
    currentCompany?: string | null
  }
  campaignName?: string
  tone?: 'professional' | 'casual' | 'friendly'
  /** Hard cap for the message body (e.g. connection notes are short). */
  maxChars?: number
}

export interface GeneratedMessage {
  subject?: string
  body: string
  /** Provider name, e.g. 'openai', 'anthropic', 'stub'. */
  provider: string
  /** Concrete model identifier, e.g. 'gpt-5', 'claude-sonnet-4-6', 'stub-v1'. */
  model: string
  /** Prompt template version — bump when the prompt changes materially. */
  promptVersion: string
}

/**
 * AI provider abstraction. The rest of the system depends only on this
 * interface; providers are registered in the AiRegistry and selected via
 * configuration, so models/providers can be swapped or mixed per use case.
 */
export interface AiProvider {
  readonly name: string
  generateMessage(input: GenerateMessageInput): Promise<GeneratedMessage>
}
