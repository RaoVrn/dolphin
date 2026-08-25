/**
 * Canonical audit action names. Format: `<entity>.<verb>`.
 * Every important networking action writes an audit_log row.
 */
export const AUDIT_ACTIONS = {
  campaignCreated: 'campaign.created',
  campaignUpdated: 'campaign.updated',
  campaignStatusChanged: 'campaign.status_changed',
  campaignProcessed: 'campaign.processed',
  contactAdded: 'contact.added',
  contactRemoved: 'contact.removed',
  contactTransitioned: 'contact.transitioned',
  messageCreateRequested: 'message.create_requested',
  messageGenerated: 'message.generated',
  messageCreated: 'message.created',
  messageUpdated: 'message.updated',
  messageDeleted: 'message.deleted',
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
