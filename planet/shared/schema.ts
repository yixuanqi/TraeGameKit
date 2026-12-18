import { z } from 'zod'
const oid=z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
export const summary=z.strictObject({
  version:z.enum(['commit','workspace']).optional(),
  id:z.uuid(), commit:oid, tree:oid, profile:z.enum(['page','ink','ink-explore','ink-idle','ink-goal','ink-multi','ink-cost']),
  status:z.enum(['queued','running','failed','passed','cancelled','stale']),
  samples:z.number().int().nonnegative(),elapsed:z.number().int().nonnegative()
})
export const state=z.strictObject({report:summary.nullable()})
