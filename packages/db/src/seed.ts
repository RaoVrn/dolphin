/**
 * DEVELOPMENT SEED — demo data for local development ONLY.
 *
 * Creates:
 *   - one demo user (demo@dolphin.local) with profile, preferences, session token
 *   - two demo campaigns with search criteria
 *   - six fictional people (source = 'demo', clearly not real profiles)
 *   - campaign↔person relationships across workflow states + event history
 *   - example messages, audit activity, and example jobs
 *
 * Safe to re-run: if the demo user already exists it prints a note and exits
 * (use `--force` to wipe and recreate all demo data). Never touches other
 * users' data and never creates production accounts.
 *
 * Usage (from repo root, after db:migrate):
 *   npm run db:seed -w @dolphin/db
 *   npm run db:seed -w @dolphin/db -- --force
 */
import { createHash, randomBytes } from 'node:crypto'

import { eq, inArray, like } from 'drizzle-orm'

import { createDb } from './index.js'
import {
  auditLog,
  campaignContacts,
  campaigns,
  jobs,
  messages,
  people,
  sessions,
  userPreferences,
  userProfiles,
  users,
  workflowEvents,
} from './schema/index.js'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL is not set (add it to .env at the repo root)')
  process.exit(1)
}

const FORCE = process.argv.includes('--force')
const DEMO_EMAIL = 'demo@dolphin.local'
const daysAgo = (days: number, hours = 0) =>
  new Date(Date.now() - days * 86400_000 - hours * 3_600_000)

const db = createDb(databaseUrl)
const existing = await db.select().from(users).where(eq(users.email, DEMO_EMAIL)).limit(1)

if (existing[0] && !FORCE) {
  console.log(
    `Demo data already exists (${DEMO_EMAIL}). Re-run with --force to wipe and recreate:\n` +
      `  npm run db:seed -w @dolphin/db -- --force`,
  )
  process.exit(0)
}

if (existing[0]) {
  const demoId = existing[0].id
  // Audit history is preserved for real users; demo audit rows are removed
  // so a forced reseed does not accumulate stale entries.
  await db.delete(auditLog).where(eq(auditLog.actorUserId, demoId))
  const demoCampaigns = await db
    .select({ id: campaigns.id })
    .from(campaigns)
    .where(eq(campaigns.userId, demoId))
  if (demoCampaigns.length > 0) {
    await db.delete(auditLog).where(
      inArray(
        auditLog.campaignId,
        demoCampaigns.map((c) => c.id),
      ),
    )
  }
  await db.delete(users).where(eq(users.id, demoId))
  await db.delete(people).where(eq(people.source, 'demo'))
  // Jobs are global (not user-scoped); demo jobs carry demo:* idempotency keys.
  await db.delete(jobs).where(like(jobs.idempotencyKey, 'demo:%'))
  console.log('Removed existing demo data.')
}

const now = new Date()
const userRows = await db
  .insert(users)
  .values({
    email: DEMO_EMAIL,
    name: 'Demo User',
    emailVerifiedAt: daysAgo(30),
    onboardingStep: 'complete',
    onboardingCompletedAt: daysAgo(25),
  })
  .returning()
const user = userRows[0]!

await db.insert(userProfiles).values({
  userId: user.id,
  headline: 'Staff Software Engineer · Distributed Systems',
  currentCompany: 'Acme Labs (fictional)',
  currentTitle: 'Staff Software Engineer',
  location: 'Bengaluru, India',
  bio: 'Demo profile for local development.',
  yearsOfExperience: 9,
  skills: ['TypeScript', 'Python', 'PostgreSQL', 'Kubernetes'],
  networkingGoals:
    'Connect with senior engineers at target companies and grow my professional network.',
})
await db
  .insert(userPreferences)
  .values({ userId: user.id, preferences: { theme: 'system', tone: 'professional' } })

// ── Campaigns ─────────────────────────────────────────────────────────────
const campaign1Rows = await db
  .insert(campaigns)
  .values({
    userId: user.id,
    name: 'Python Engineers at Samsung',
    description: 'Connect with Python engineers at Samsung for networking/job opportunities.',
    status: 'active',
    filters: {
      companies: ['Samsung'],
      titles: ['Software Engineer'],
      technologies: ['Python'],
      locations: ['India'],
      seniorities: ['mid', 'senior'],
    },
    activatedAt: daysAgo(14),
  })
  .returning()
const campaign1 = campaign1Rows[0]!

const campaign2Rows = await db
  .insert(campaigns)
  .values({
    userId: user.id,
    name: 'AI/ML Researchers in Bengaluru',
    description: 'Research-focused contacts working on LLMs and deep learning in Bengaluru.',
    status: 'paused',
    filters: {
      companies: ['Microsoft', 'Google'],
      technologies: ['PyTorch', 'TensorFlow'],
      industries: ['Artificial Intelligence'],
      keywords: ['LLM', 'machine learning'],
    },
    activatedAt: daysAgo(7),
  })
  .returning()
const campaign2 = campaign2Rows[0]!

// ── People (all fictional) ────────────────────────────────────────────────
const mkPerson = (fullName: string, fields: Partial<typeof people.$inferInsert>) =>
  db
    .insert(people)
    .values({
      fullName,
      source: 'demo',
      metadata: { demo: true },
      technologies: [],
      ...fields,
    })
    .returning()
    .then((rows) => rows[0]!)

const [ananya, rohan, kavya, vikram] = await Promise.all([
  mkPerson('Ananya Iyer', {
    headline: 'Staff Software Engineer · Samsung Research India',
    company: 'Samsung Research India',
    title: 'Staff Software Engineer',
    location: 'Bengaluru, India',
    technologies: ['Python', 'Go', 'Kubernetes'],
    bio: 'Fictional demo profile.',
    externalId: 'demo-ananya-iyer',
    discoveredAt: daysAgo(14),
  }),
  mkPerson('Rohan Mehta', {
    headline: 'Senior Software Engineer · Samsung India',
    company: 'Samsung India',
    title: 'Senior Software Engineer',
    location: 'Noida, India',
    technologies: ['Python', 'Django', 'AWS'],
    bio: 'Fictional demo profile.',
    externalId: 'demo-rohan-mehta',
    discoveredAt: daysAgo(14),
  }),
  mkPerson('Kavya Nair', {
    headline: 'Software Engineer II · Samsung R&D India',
    company: 'Samsung R&D India',
    title: 'Software Engineer II',
    location: 'Bengaluru, India',
    technologies: ['Python', 'C++', 'Android'],
    bio: 'Fictional demo profile.',
    externalId: 'demo-kavya-nair',
    discoveredAt: daysAgo(13),
  }),
  mkPerson('Vikram Rao', {
    headline: 'Tech Lead · Samsung Electronics',
    company: 'Samsung Electronics',
    title: 'Tech Lead',
    location: 'Suwon, South Korea',
    technologies: ['Python', 'Rust'],
    bio: 'Fictional demo profile.',
    externalId: 'demo-vikram-rao',
    discoveredAt: daysAgo(13),
  }),
])

const [arjun, meera] = await Promise.all([
  mkPerson('Arjun Kulkarni', {
    headline: 'Applied Scientist · Microsoft Research India',
    company: 'Microsoft Research India',
    title: 'Applied Scientist',
    location: 'Bengaluru, India',
    technologies: ['PyTorch', 'Python', 'LLM'],
    bio: 'Fictional demo profile.',
    externalId: 'demo-arjun-kulkarni',
    discoveredAt: daysAgo(7),
  }),
  mkPerson('Meera Deshpande', {
    headline: 'Research Engineer · Google DeepMind India',
    company: 'Google DeepMind India',
    title: 'Research Engineer',
    location: 'Bengaluru, India',
    technologies: ['TensorFlow', 'Python'],
    bio: 'Fictional demo profile.',
    externalId: 'demo-meera-deshpande',
    discoveredAt: daysAgo(7),
  }),
])

// ── Contacts + workflow history ───────────────────────────────────────────
async function addContact(
  campaignId: string,
  personId: string,
  opts: {
    score: number
    explanation: string
    status: typeof campaignContacts.$inferInsert.status
    path?: (typeof workflowEvents.$inferInsert.toStatus)[]
    notes?: string
  },
) {
  const contactRows = await db
    .insert(campaignContacts)
    .values({
      campaignId,
      personId,
      status: opts.status,
      relevanceScore: opts.score,
      matchExplanation: opts.explanation,
      notes: opts.notes,
    })
    .returning()
  const contact = contactRows[0]!

  await db.insert(workflowEvents).values({
    contactId: contact.id,
    fromStatus: null,
    toStatus: 'discovered',
    actorUserId: null,
    createdAt: daysAgo(14, 2),
  })

  const path = opts.path ?? []
  for (const to of path) {
    await db.insert(workflowEvents).values({
      contactId: contact.id,
      fromStatus: 'discovered',
      toStatus: to,
      actorUserId: user.id,
    })
  }
  return contact
}

const contactRows = await Promise.all([
  addContact(campaign1.id, ananya.id, {
    score: 0.95,
    explanation: 'Matches Samsung + Software Engineer + Python + India criteria.',
    status: 'connected',
    path: ['reviewed', 'selected', 'contacted', 'connection_requested', 'connected'],
  }),
  addContact(campaign1.id, rohan.id, {
    score: 0.88,
    explanation: 'Matches Samsung + Python + India criteria.',
    status: 'selected',
    path: ['reviewed', 'selected'],
  }),
  addContact(campaign1.id, kavya.id, {
    score: 0.8,
    explanation: 'Matches Samsung + Software Engineer + India criteria.',
    status: 'reviewed',
    path: ['reviewed'],
  }),
  addContact(campaign1.id, vikram.id, {
    score: 0.7,
    explanation: 'Matches Samsung + Python criteria; location outside campaign target.',
    status: 'discovered',
    notes: 'Outside India — review before outreach.',
  }),
  addContact(campaign2.id, arjun.id, {
    score: 0.9,
    explanation: 'Matches Microsoft + PyTorch + LLM + Bengaluru criteria.',
    status: 'discovered',
  }),
  addContact(campaign2.id, meera.id, {
    score: 0.85,
    explanation: 'Matches Google + TensorFlow + Bengaluru criteria.',
    status: 'discovered',
  }),
])
const contactAnanya = contactRows[0]!

// Milestone timestamps for the connected contact (transition write path).
await db
  .update(campaignContacts)
  .set({
    selectedAt: daysAgo(9),
    contactedAt: daysAgo(8),
    connectedAt: daysAgo(6),
    lastActivityAt: daysAgo(6),
    updatedAt: now,
  })
  .where(eq(campaignContacts.id, contactAnanya.id))

// ── Messages (draft + ready — never auto-marked sent) ─────────────────
await db.insert(messages).values([
  {
    contactId: contactAnanya.id,
    channel: 'connection_note',
    body:
      'Hi Ananya, I came across your profile while researching staff software engineers at Samsung ' +
      'working with Python — your work on the platform team looks impressive. I would love to connect ' +
      'and learn more about your experience.',
    status: 'draft',
    generatedBy: 'ai',
    provider: 'demo',
    model: 'demo-model-v1',
    promptVersion: 'demo-v1',
    usage: { inputTokens: 128, outputTokens: 64 },
    createdAt: daysAgo(6),
  },
  {
    contactId: contactAnanya.id,
    channel: 'inmail',
    subject: 'Re: Connecting — Staff Software Engineer at Samsung Research',
    body:
      'Hi Ananya, thanks for connecting! Your perspective on scaling Python services would be really ' +
      'valuable to our team — would you be open to a short chat next week?',
    status: 'ready',
    generatedBy: 'ai',
    provider: 'demo',
    model: 'demo-model-v1',
    promptVersion: 'demo-v1',
    createdAt: daysAgo(4),
  },
])

// ── Audit activity ────────────────────────────────────────────────────────
await db.insert(auditLog).values([
  {
    actorUserId: user.id,
    action: 'campaign.created',
    entityType: 'campaign',
    entityId: campaign1.id,
    campaignId: campaign1.id,
    data: { name: campaign1.name },
    createdAt: daysAgo(14),
  },
  {
    actorUserId: user.id,
    action: 'campaign.status_changed',
    entityType: 'campaign',
    entityId: campaign1.id,
    campaignId: campaign1.id,
    data: { from: 'draft', to: 'active' },
    createdAt: daysAgo(14),
  },
  {
    actorUserId: user.id,
    action: 'campaign.processed',
    entityType: 'campaign',
    entityId: campaign1.id,
    campaignId: campaign1.id,
    personId: null,
    data: { source: 'demo', found: 4, added: 4 },
    createdAt: daysAgo(14),
  },
  {
    actorUserId: user.id,
    action: 'contact.transitioned',
    entityType: 'campaign_contact',
    entityId: contactAnanya.id,
    campaignId: campaign1.id,
    personId: ananya.id,
    data: { from: 'contacted', to: 'connected' },
    createdAt: daysAgo(6),
  },
  {
    actorUserId: user.id,
    action: 'message.generated',
    entityType: 'message',
    entityId: campaign1.id,
    campaignId: campaign1.id,
    personId: ananya.id,
    data: { provider: 'demo', model: 'demo-model-v1', channel: 'inmail' },
    createdAt: daysAgo(4),
  },
  {
    actorUserId: user.id,
    action: 'campaign.created',
    entityType: 'campaign',
    entityId: campaign2.id,
    campaignId: campaign2.id,
    data: { name: campaign2.name },
    createdAt: daysAgo(7),
  },
])

// ── Example jobs (terminal states — the worker will not pick these up) ────
await db.insert(jobs).values([
  {
    type: 'campaign.process',
    payload: { campaignId: campaign1.id },
    userId: user.id,
    status: 'succeeded',
    priority: 0,
    attempts: 1,
    maxAttempts: 5,
    idempotencyKey: 'demo:campaign.process:samsung-python:initial',
    startedAt: daysAgo(14),
    completedAt: daysAgo(14, 1),
    createdAt: daysAgo(14),
  },
  {
    type: 'profile.enrich',
    payload: { personId: rohan.id },
    userId: user.id,
    status: 'failed',
    priority: 0,
    attempts: 5,
    maxAttempts: 5,
    idempotencyKey: 'demo:profile.enrich:rohan:failed',
    error: 'demo failure: no enrichment provider configured',
    startedAt: daysAgo(3),
    failedAt: daysAgo(3, 1),
    createdAt: daysAgo(3),
  },
])

// ── Session token for API testing ─────────────────────────────────────────
const token = randomBytes(32).toString('base64url')
await db.insert(sessions).values({
  userId: user.id,
  tokenHash: createHash('sha256').update(token).digest('hex'),
  expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
})

// ── Summary ───────────────────────────────────────────────────────────────
console.log('Dolphin development seed complete — demo data only, no real people/accounts.')
console.log('  demo user:  demo@dolphin.local')
console.log(
  '  campaigns:  "Python Engineers at Samsung" (active), "AI/ML Researchers in Bengaluru" (paused)',
)
console.log('  people:     6 fictional profiles (source=demo)')
console.log('  contacts:   4 + 2 across workflow states (discovered → connected)')
console.log('  messages:   2 (draft + ready) for the connected contact')
console.log('  jobs:       1 succeeded + 1 failed (terminal, not picked up by the worker)')
console.log('')
console.log('Session token (valid 30 days, shown once):')
console.log(`  ${token}`)
console.log('')
console.log('Try the API:')
console.log(`  curl -H "Authorization: Bearer ${token}" http://localhost:4000/v1/me`)
process.exit(0)
