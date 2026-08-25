/**
 * Canonical audit action names. Format: `<entity>.<verb>`.
 * Every important networking action writes an audit_log row.
 */
export const AUDIT_ACTIONS = {
  campaignCreated: 'campaign.created',
  campaignUpdated: 'campaign.updated',
  campaignStatusChanged: 'campaign.status_changed',
  campaignProcessed: 'campaign.processed',
  contactTransitioned: 'contact.transitioned',
  messageGenerateRequested: 'message.generate_requested',
  messageGenerated: 'message.generated',
  messageUpdated: 'message.updated',
  integrationConnected: 'integration.connected',
  integrationRevoked: 'integration.revoked',
  integrationEvent: 'integration.event',
  profileEnriched: 'profile.enriched',
  userUpdated: 'user.updated',
  preferencesUpdated: 'preferences.updated',
  onboardingUpdated: 'onboarding.updated',
} as const

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS]

export const AUDIT_RESULTS = ['success', 'failure'] as const
export type AuditResult = (typeof AUDIT_RESULTS)[number]
