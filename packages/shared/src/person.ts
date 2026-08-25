import { z } from 'zod'

/**
 * A professional profile as returned by a people data source.
 *
 * Only `fullName` and `source` are guaranteed — different sources provide
 * different fields, so everything else is optional. `metadata` carries
 * source-specific extras that don't map onto the normalized shape.
 */
export const discoveredPersonSchema = z.object({
  fullName: z.string().min(1).max(300),
  headline: z.string().max(500).nullish(),
  company: z.string().max(300).nullish(),
  title: z.string().max(300).nullish(),
  location: z.string().max(300).nullish(),
  profileUrl: z.url().nullish(),
  profileImageUrl: z.url().nullish(),
  technologies: z.array(z.string().min(1).max(100)).max(100).nullish(),
  source: z.string().min(1).max(100),
  externalId: z.string().max(300).nullish(),
  metadata: z.record(z.string(), z.unknown()).nullish(),
})

export type DiscoveredPerson = z.infer<typeof discoveredPersonSchema>
