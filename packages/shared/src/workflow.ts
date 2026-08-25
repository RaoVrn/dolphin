import { z } from 'zod'

/**
 * Networking workflow states for a contact discovered through a campaign.
 * Order roughly follows the expected lifecycle.
 */
export const WORKFLOW_STATUSES = [
  'discovered',
  'reviewed',
  'selected',
  'contacted',
  'connection_requested',
  'connected',
  'replied',
  'follow_up_required',
  'completed',
] as const

export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number]

export const workflowStatusSchema = z.enum(WORKFLOW_STATUSES)

/**
 * Allowed state transitions. Every transition is recorded in
 * `workflow_events` (see @dolphin/db) so the workflow is fully auditable.
 *
 * `completed` is terminal. Early states may skip forward (e.g. a user may
 * mark a discovered contact as completed without further action).
 */
export const WORKFLOW_TRANSITIONS: Record<WorkflowStatus, readonly WorkflowStatus[]> = {
  discovered: ['reviewed', 'completed'],
  reviewed: ['selected', 'completed'],
  selected: ['contacted', 'completed'],
  contacted: ['connection_requested', 'follow_up_required', 'completed'],
  connection_requested: ['connected', 'follow_up_required', 'completed'],
  connected: ['replied', 'follow_up_required', 'completed'],
  replied: ['follow_up_required', 'completed'],
  follow_up_required: ['contacted', 'completed'],
  completed: [],
}

export function canTransition(from: WorkflowStatus, to: WorkflowStatus): boolean {
  return WORKFLOW_TRANSITIONS[from].includes(to)
}

export const transitionRequestSchema = z.object({
  to: workflowStatusSchema,
  reason: z.string().max(2000).optional(),
})

export type TransitionRequest = z.infer<typeof transitionRequestSchema>
