import { and, eq } from 'drizzle-orm'

import {
  auditLog,
  campaignContacts,
  campaigns,
  messages,
  people,
  userProfiles,
  users,
  workflowEvents,
  type Database,
} from '@dolphin/db'
import { AiRegistry, StubAiProvider } from '@dolphin/ai'
import { IntegrationRegistry, StubPeopleDataSource } from '@dolphin/integrations'
import { type JobContext, type Worker } from '@dolphin/jobs'
import {
  AUDIT_ACTIONS,
  campaignFiltersSchema,
  discoveredPersonSchema,
  type DiscoveredPerson,
  type JobPayload,
} from '@dolphin/shared'

import { env } from './env.js'

const aiRegistry = new AiRegistry().register(new StubAiProvider())
const sourceRegistry = new IntegrationRegistry().register(new StubPeopleDataSource())

/** Insert or refresh a discovered person; returns the people.id. */
async function upsertPerson(db: Database, p: DiscoveredPerson): Promise<string> {
  const values = {
    fullName: p.fullName,
    headline: p.headline ?? null,
    company: p.company ?? null,
    title: p.title ?? null,
    location: p.location ?? null,
    profileUrl: p.profileUrl ?? null,
    profileImageUrl: p.profileImageUrl ?? null,
    technologies: p.technologies ?? [],
    source: p.source,
    externalId: p.externalId ?? null,
    metadata: p.metadata ?? {},
    updatedAt: new Date(),
  }

  if (p.externalId) {
    const rows = await db
      .insert(people)
      .values(values)
      .onConflictDoUpdate({ target: [people.source, people.externalId], set: values })
      .returning({ id: people.id })
    return rows[0]!.id
  }

  if (p.profileUrl) {
    const existing = await db
      .select({ id: people.id })
      .from(people)
      .where(eq(people.profileUrl, p.profileUrl))
      .limit(1)
    if (existing[0]) return existing[0].id
  }

  const rows = await db.insert(people).values(values).returning({ id: people.id })
  return rows[0]!.id
}

async function handleCampaignProcess(payload: JobPayload<'campaign.process'>, ctx: JobContext) {
  const { db, logger: log } = ctx
  const [campaign] = await db
    .select()
    .from(campaigns)
    .where(eq(campaigns.id, payload.campaignId))
    .limit(1)
  if (!campaign) throw new Error(`campaign ${payload.campaignId} not found`)

  if (campaign.status !== 'active') {
    log.info('skipping: campaign is not active', {
      campaignId: campaign.id,
      status: campaign.status,
    })
    return
  }

  const filters = campaignFiltersSchema.parse(campaign.filters)
  const source = sourceRegistry.get(env.PEOPLE_SOURCE)
  const { people: found } = await source.searchPeople({ filters, limit: 100 })

  let added = 0
  for (const raw of found) {
    const person = discoveredPersonSchema.parse(raw)
    const personId = await upsertPerson(db, person)

    const inserted = await db
      .insert(campaignContacts)
      .values({ campaignId: campaign.id, personId })
      .onConflictDoNothing()
      .returning({ id: campaignContacts.id })

    if (inserted[0]) {
      added += 1
      await db.insert(workflowEvents).values({
        contactId: inserted[0].id,
        fromStatus: null,
        toStatus: 'discovered',
        actorUserId: null, // system
      })
    }
  }

  await db.insert(auditLog).values({
    actorUserId: campaign.userId,
    action: AUDIT_ACTIONS.campaignProcessed,
    entityType: 'campaign',
    entityId: campaign.id,
    campaignId: campaign.id,
    data: { source: source.name, found: found.length, added },
  })

  log.info('campaign processed', { campaignId: campaign.id, found: found.length, added })
}

async function handleMessageGenerate(payload: JobPayload<'message.generate'>, ctx: JobContext) {
  const { db, logger: log } = ctx

  const rows = await db
    .select({ contact: campaignContacts, person: people, campaign: campaigns })
    .from(campaignContacts)
    .innerJoin(people, eq(people.id, campaignContacts.personId))
    .innerJoin(campaigns, eq(campaigns.id, campaignContacts.campaignId))
    .where(eq(campaignContacts.id, payload.contactId))
    .limit(1)
  const row = rows[0]
  if (!row) throw new Error(`contact ${payload.contactId} not found`)

  const [sender] = await db
    .select({ user: users, profile: userProfiles })
    .from(users)
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(eq(users.id, row.campaign.userId))
    .limit(1)

  const provider = aiRegistry.get(env.AI_PROVIDER)
  const generated = await provider.generateMessage({
    person: row.person,
    channel: payload.channel,
    sender: sender
      ? {
          name: sender.user.name,
          headline: sender.profile?.headline,
          currentCompany: sender.profile?.currentCompany,
        }
      : undefined,
    campaignName: row.campaign.name,
  })

  const [message] = await db
    .insert(messages)
    .values({
      contactId: row.contact.id,
      channel: payload.channel,
      subject: generated.subject,
      body: generated.body,
      status: 'draft',
      generatedBy: 'ai',
      provider: generated.provider,
      model: generated.model,
      promptVersion: generated.promptVersion,
    })
    .returning({ id: messages.id })

  await db.insert(auditLog).values({
    actorUserId: row.campaign.userId,
    action: AUDIT_ACTIONS.messageGenerated,
    entityType: 'message',
    entityId: message!.id,
    campaignId: row.campaign.id,
    data: { provider: generated.provider, model: generated.model, channel: payload.channel },
  })

  log.info('message generated', { contactId: row.contact.id, messageId: message!.id })
}

/** Enrichment providers register later; stub records the attempt for observability. */
async function handleProfileEnrich(payload: JobPayload<'profile.enrich'>, ctx: JobContext) {
  ctx.logger.info('profile enrichment stubbed (no provider configured)', {
    personId: payload.personId,
  })
}

async function handleIntegrationEvent(payload: JobPayload<'integration.event'>, ctx: JobContext) {
  ctx.logger.info('integration event stubbed', {
    integrationId: payload.integrationId,
    eventType: payload.eventType,
  })
}

/** Surfaces contacts that need a follow-up; scheduling logic lands with a real source. */
async function handleFollowupCheck(_payload: JobPayload<'followup.check'>, ctx: JobContext) {
  const { db, logger: log } = ctx
  const due = await db
    .select({ id: campaignContacts.id })
    .from(campaignContacts)
    .where(and(eq(campaignContacts.status, 'follow_up_required')))
    .limit(500)
  log.info('follow-up check complete', { due: due.length })
}

export function registerHandlers(worker: Worker): void {
  worker
    .register('campaign.process', (p, ctx) =>
      handleCampaignProcess(p as JobPayload<'campaign.process'>, ctx),
    )
    .register('message.generate', (p, ctx) =>
      handleMessageGenerate(p as JobPayload<'message.generate'>, ctx),
    )
    .register('profile.enrich', (p, ctx) =>
      handleProfileEnrich(p as JobPayload<'profile.enrich'>, ctx),
    )
    .register('integration.event', (p, ctx) =>
      handleIntegrationEvent(p as JobPayload<'integration.event'>, ctx),
    )
    .register('followup.check', (p, ctx) =>
      handleFollowupCheck(p as JobPayload<'followup.check'>, ctx),
    )
}
