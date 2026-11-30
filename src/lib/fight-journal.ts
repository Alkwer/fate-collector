import { z } from '../../shared/validation'
import { leagueGoalSchema, omenMaps, profitObjectives } from './league-challenges'

const text = (limit: number) => z.string().trim().max(limit)
export const invocationSnapshotSchema = z.object({
  id: z.string().uuid(),
  areaId: z.string().uuid(),
  invokedAt: z.string().datetime({ offset: true }),
  mapName: text(160),
  gameVersion: text(64),
  inputs: z.array(z.object({ name: text(160), tier: z.number().int().min(1).max(100).nullable() }).strict()).min(1).max(3),
  modeledPreview: text(1800),
}).strict()
export type InvocationSnapshot = z.infer<typeof invocationSnapshotSchema>
export type InvocationAction = Pick<InvocationSnapshot, 'mapName' | 'gameVersion' | 'modeledPreview'> & { cardIds: string[] }

export const fightOutcomeSchema = z.object({
  boss: text(160),
  bossStatus: z.enum(['unknown', 'killed', 'not-killed']),
  mapName: text(160),
  gameVersion: text(64),
  gamePreview: text(1800),
  loot: z.discriminatedUnion('status', [
    z.object({ status: z.literal('unchecked') }).strict(),
    z.object({ status: z.literal('none') }).strict(),
    z.object({ status: z.literal('items'), items: text(1800).min(1) }).strict(),
  ]),
}).strict()
export type FightOutcome = z.infer<typeof fightOutcomeSchema>
const fightEntrySchema = z.object({ invocation: invocationSnapshotSchema, outcome: fightOutcomeSchema }).strict()
export type FightEntry = z.infer<typeof fightEntrySchema>

const journalSchema = z.object({
  entries: z.array(fightEntrySchema),
  goal: leagueGoalSchema,
  progress: z.record(z.string().max(80), z.number().int().min(0).max(60)),
}).strict()
export type FightJournal = z.infer<typeof journalSchema>
export type OmenMap = typeof omenMaps[number]
export const omenMapSchema = z.enum(omenMaps).nullable()
export const journalStorageKey = 'fate-collector.fight-journal.v1'

const progressLimits = new Map<string, number>([
  ...profitObjectives.map(row => [`profit:${row.id}`, row.target] as const),
  ...omenMaps.map(map => [`omen:${map}`, 1] as const),
])
const backupSchema = z.object({
  kind: z.literal('fate-collector.fight-journal'),
  schemaVersion: z.literal(1),
  journal: journalSchema.extend({
    entries: journalSchema.shape.entries.refine(entries => new Set(entries.map(row => row.invocation.id.toLowerCase())).size === entries.length),
    progress: z.strictObject(Object.fromEntries([...progressLimits].map(([key, limit]) => [key, z.number().int().min(0).max(limit).optional()]))),
  }),
}).strict()

export function createFightJournalBackup(journal: FightJournal) {
  return backupSchema.parse({ kind: 'fate-collector.fight-journal', schemaVersion: 1, journal })
}

export async function readFightJournalBackup(file: Pick<File, 'size' | 'text'>): Promise<FightJournal> {
  if (file.size > 16 * 1024 * 1024) throw new Error('Choose a fight journal backup no larger than 16 MiB.')
  let value: unknown
  try { value = JSON.parse(await file.text()) }
  catch { throw new Error('The fight journal backup could not be read as JSON.') }
  if (value && typeof value === 'object' && 'kind' in value && value.kind === 'fate-collector.fight-journal'
    && 'schemaVersion' in value && value.schemaVersion !== 1) {
    throw new Error('This fight journal backup version is unsupported.')
  }
  const backup = backupSchema.safeParse(value)
  if (!backup.success) throw new Error('Choose a valid fight journal backup. Check for invalid values or duplicate fight IDs.')
  return backup.data.journal as FightJournal
}

export function planFightJournalImport(local: FightJournal, backup: FightJournal) {
  const existing = new Map(local.entries.map(row => [row.invocation.id.toLowerCase(), row]))
  const added: FightEntry[] = []
  let fightConflicts = 0
  for (const row of backup.entries) {
    const id = row.invocation.id.toLowerCase()
    const saved = existing.get(id)
    if (!saved) added.push(row)
    else if (JSON.stringify({ ...saved, invocation: { ...saved.invocation, id } }) !== JSON.stringify({ ...row, invocation: { ...row.invocation, id } })) fightConflicts++
  }
  const progress = { ...local.progress }
  let progressAdded = 0
  let progressConflicts = 0
  for (const [key, count] of Object.entries(backup.progress)) {
    if (!Object.hasOwn(progress, key)) {
      progress[key] = count
      progressAdded++
    } else if (progress[key] !== count) progressConflicts++
  }
  const goalAdded = !local.goal && !!backup.goal
  const goalConflict = !!local.goal && !!backup.goal && JSON.stringify(local.goal) !== JSON.stringify(backup.goal)
  return {
    journal: { entries: [...local.entries, ...added], progress, goal: local.goal ?? backup.goal },
    fightsAdded: added.length, progressAdded, goalAdded, fightConflicts, progressConflicts, goalConflict,
  }
}

export function loadFightJournal(storage: Pick<Storage, 'getItem'>): FightJournal {
  const stored = storage.getItem(journalStorageKey)
  return stored === null ? { entries: [], goal: null, progress: {} } : journalSchema.parse(JSON.parse(stored))
}

export function updateFightJournal(storage: Pick<Storage, 'getItem' | 'setItem'>, update: (journal: FightJournal) => FightJournal): FightJournal {
  const current = loadFightJournal(storage)
  const changed = update(current)
  if (changed === current) return current
  return saveFightJournal(storage, changed)
}

export function saveFightJournal(storage: Pick<Storage, 'setItem'>, changed: FightJournal): FightJournal {
  const next = journalSchema.parse(changed)
  storage.setItem(journalStorageKey, JSON.stringify(next))
  return next
}

export function putFightEntry(journal: FightJournal, entry: FightEntry): FightJournal {
  return { ...journal, entries: [entry, ...journal.entries.filter(row => row.invocation.id !== entry.invocation.id)] }
}

export function removeFightEntry(journal: FightJournal, invocationId: string): FightJournal {
  const entries = journal.entries.filter(row => row.invocation.id.toLowerCase() !== invocationId.toLowerCase())
  return entries.length === journal.entries.length ? journal : { ...journal, entries }
}

export const journalDraftStorageKey = 'fate-collector.fight-journal-drafts.v1'
const draftSchema = z.object({
  invocation: invocationSnapshotSchema,
  base: fightOutcomeSchema.nullable(),
  fields: fightOutcomeSchema.omit({ loot: true }).extend({
    boss: z.string().max(160),
    mapName: z.string().max(160),
    gameVersion: z.string().max(64),
    gamePreview: z.string().max(1800),
    lootStatus: z.enum(['unchecked', 'none', 'items']),
    lootItems: z.string().max(1800),
  }).strict(),
}).strict()
export type FightDraft = z.infer<typeof draftSchema>
export type EntryDraft = FightDraft['fields']

export function loadFightDrafts(storage: Pick<Storage, 'getItem'>): FightDraft[] {
  const saved = storage.getItem(journalDraftStorageKey)
  return saved === null ? [] : z.array(draftSchema).parse(JSON.parse(saved))
}

export function saveFightDrafts(storage: Pick<Storage, 'setItem' | 'removeItem'>, drafts: FightDraft[]) {
  if (drafts.length) storage.setItem(journalDraftStorageKey, JSON.stringify(drafts))
  else storage.removeItem(journalDraftStorageKey)
}

export function entryDraft(invocation: InvocationSnapshot, outcome: FightOutcome | null): EntryDraft {
  const current = outcome ?? initialFightOutcome(invocation)
  const { loot, ...fields } = current
  return { ...fields, lootStatus: loot.status, lootItems: loot.status === 'items' ? loot.items : '' }
}

function initialFightOutcome(invocation: InvocationSnapshot): FightOutcome {
  return {
    mapName: invocation.mapName, gameVersion: invocation.gameVersion, boss: '', bossStatus: 'unknown', gamePreview: '', loot: { status: 'unchecked' },
  }
}

const outcomeFields = ['mapName', 'gameVersion', 'boss', 'bossStatus', 'gamePreview', 'loot'] as const
type OutcomeField = typeof outcomeFields[number]
type FieldValue = FightOutcome[OutcomeField]
export type FightFieldConflict = { field: OutcomeField; saved: FieldValue; draft: FieldValue }
export type FightConflictChoices = Partial<Record<OutcomeField, { saved: FieldValue; use: 'saved' | 'draft' }>>
export type FightSaveResult = { status: 'saved'; journal: FightJournal } | { status: 'removed' } | { status: 'conflict'; fields: FightFieldConflict[] }

export function prepareFightSave(journal: FightJournal, invocation: InvocationSnapshot, base: FightOutcome | null,
  outcome: FightOutcome, choices: FightConflictChoices = {}): FightSaveResult {
  const entry = journal.entries.find(row => row.invocation.id.toLowerCase() === invocation.id.toLowerCase())
  if (!entry) {
    if (base) return { status: 'removed' }
    return { status: 'saved', journal: putFightEntry(journal, { invocation, outcome }) }
  }
  const original = base ?? initialFightOutcome(invocation)
  const saved = entry.outcome
  const merged = { ...saved }
  const fields: FightFieldConflict[] = []
  function mergeField<K extends OutcomeField>(field: K) {
    const chosen = choices[field]
    const mine = outcome[field]
    if (JSON.stringify(mine) === JSON.stringify(original[field]) || JSON.stringify(mine) === JSON.stringify(saved[field])) return
    if (JSON.stringify(saved[field]) === JSON.stringify(original[field])) {
      merged[field] = mine
    } else if (chosen && JSON.stringify(chosen.saved) === JSON.stringify(saved[field])) {
      if (chosen.use === 'draft') merged[field] = mine
    } else {
      fields.push({ field, saved: saved[field], draft: mine })
    }
  }
  outcomeFields.forEach(mergeField)
  if (fields.length) return { status: 'conflict', fields }
  return {
    status: 'saved',
    journal: JSON.stringify(merged) === JSON.stringify(saved) ? journal : putFightEntry(journal, { ...entry, outcome: merged }),
  }
}

export const journalWriteLock = 'fate-collector.fight-journal-write'
export async function withFightJournalWrite<T>(operation: () => T): Promise<T> {
  if (!navigator.locks) throw new Error('Fight journal writes require browser lock support.')
  return navigator.locks.request(journalWriteLock, async () => {
    try {
      return operation()
    } finally {
      // Firefox publishes localStorage changes at the end of the writing task.
      // Hold the lock until that checkpoint before another tab reads the journal.
      await new Promise<void>(resolve => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => {
          channel.port1.close()
          channel.port2.close()
          resolve()
        }
        channel.port2.postMessage(null)
      })
    }
  })
}
