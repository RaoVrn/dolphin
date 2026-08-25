import type { AiProvider, GenerateMessageInput, GeneratedMessage } from './types.js'

/**
 * Deterministic template provider used until a real provider is configured
 * (AI_PROVIDER + provider API key). Lets the full pipeline — job queue,
 * message persistence, audit trail — run end to end in development without
 * external calls. NOT for production output quality.
 */
export class StubAiProvider implements AiProvider {
  readonly name = 'stub'
  private readonly promptVersion = 'stub-v1'

  generateMessage(input: GenerateMessageInput): Promise<GeneratedMessage> {
    const { person, channel } = input
    const firstName = person.fullName.split(' ')[0] ?? person.fullName
    const role = person.title ? `${person.title}` : 'your work'
    const where = person.company ? ` at ${person.company}` : ''
    const tech = person.technologies?.length
      ? ` — especially your work with ${person.technologies.slice(0, 3).join(', ')}`
      : ''

    const body =
      `Hi ${firstName}, I came across your profile while researching ${role}${where}${tech}. ` +
      `I'd love to connect and learn more about your experience.`

    const maxChars = input.maxChars ?? (channel === 'connection_note' ? 300 : 2000)
    const needsSubject = channel === 'email' || channel === 'inmail'

    return Promise.resolve({
      subject: needsSubject ? `Connecting — ${role}${where}` : undefined,
      body: body.slice(0, maxChars),
      provider: this.name,
      model: 'stub-v1',
      promptVersion: this.promptVersion,
    })
  }
}
