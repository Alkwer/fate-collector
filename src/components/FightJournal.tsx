import { useEffect, useRef, useState, type FormEvent } from 'react'
import { DetailPanel, type DetailPanelHandle } from './DetailPanel'
import {
  createFightJournalBackup, entryDraft, fightOutcomeSchema, loadFightJournal, planFightJournalImport, readFightJournalBackup,
  type EntryDraft, type FightConflictChoices, type FightFieldConflict,
  type FightEntry, type FightJournal as Journal, type InvocationSnapshot,
} from '../lib/fight-journal'
import { downloadJson } from '../lib/download'
import type { FightJournalControl } from '../lib/useFightJournal'
import './fight-journal.css'

const outcomeFieldNames = {
  mapName: 'Map or area', gameVersion: 'Game version', boss: 'Boss name', bossStatus: 'Boss killed',
  gamePreview: 'Invocation preview in game', loot: 'Loot observed',
}

function formatConflictValue(field: FightFieldConflict['field'], value: FightFieldConflict['saved']): string {
  if (typeof value === 'object') {
    if (value.status === 'items') return value.items
    return value.status === 'none' ? 'Checked · none observed' : 'Not checked'
  }
  if (field === 'bossStatus') return value === 'unknown' ? 'Unconfirmed' : value === 'killed' ? 'Killed' : 'Not killed'
  return value || 'Empty'
}

function OutcomeForm({ control, invocation, entry, onSelect, onSave }: {
  control: FightJournalControl
  invocation: InvocationSnapshot
  entry?: FightEntry
  onSelect: () => void
  onSave: (close: boolean) => void
}) {
  const saving = control.savingOutcome
  const pending = control.drafts[invocation.id.toLowerCase()]
  const base = pending ? pending.base : entry?.outcome ?? null
  const draft = pending?.fields ?? entryDraft(invocation, base)
  const [conflicts, setConflicts] = useState<FightFieldConflict[]>([])
  const [decisions, setDecisions] = useState<FightConflictChoices>({})
  const [removedDuringSave, setRemovedDuringSave] = useState(false)
  const removed = !entry && (removedDuringSave || !!pending?.base)
  const reviewHeading = useRef<HTMLHeadingElement>(null)
  const focusEditor = useRef(false)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (conflicts.length || removedDuringSave) reviewHeading.current?.focus()
  }, [conflicts, removedDuringSave])

  function setField<K extends keyof EntryDraft>(key: K, value: EntryDraft[K]) {
    setConflicts([])
    setDecisions({})
    onSelect()
    control.editDraft(invocation, base, { ...draft, [key]: value })
  }

  function discard() {
    setConflicts([])
    setDecisions({})
    setRemovedDuringSave(false)
    control.discardDraft(invocation.id)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || removed) return
    const { lootStatus, lootItems, ...fields } = draft
    const parsed = fightOutcomeSchema.safeParse({
      ...fields,
      loot: lootStatus === 'items' ? { status: lootStatus, items: lootItems } : { status: lootStatus },
    })
    if (!parsed.success) return
    const result = await control.saveOutcome(invocation, base, parsed.data, decisions)
    if (result?.status === 'saved') onSave(mounted.current)
    if (!mounted.current) return
    if (result?.status === 'removed') setRemovedDuringSave(true)
    if (result?.status === 'conflict') {
      setConflicts(result.fields)
      setDecisions(previous => {
        const next = { ...previous }
        for (const { field } of result.fields) delete next[field]
        return next
      })
    }
  }

  if (pending?.recovered) return <div className="fight-draft-recovery">
    <h3>Unsaved fight draft</h3>
    <p>Resume the edits from before this tab reloaded, or discard the draft.</p>
    <div className="fight-form-actions">
      <button type="button" className="primary-button" disabled={saving} onClick={() => {
        focusEditor.current = true
        onSelect()
        control.resumeDraft(invocation.id)
      }}>Resume draft</button>
      <button type="button" disabled={saving} onClick={() => {
        focusEditor.current = true
        onSelect()
        discard()
      }}>Discard draft</button>
    </div>
  </div>

  return <form className="fight-journal-form" onSubmit={event => void save(event)}>
    <div className="fight-inputs">
      <h3>Fates used</h3>
      <ol>{invocation.inputs.map((input, index) => <li key={index}>{input.name || 'Unnamed Fate'} · {input.tier ? 'Tier ' + input.tier : 'Tier unconfirmed'}</li>)}</ol>
      {invocation.modeledPreview && <p className="hint">{invocation.modeledPreview}</p>}
    </div>
    {removed && <div className="fight-draft-recovery">
      <h3 ref={reviewHeading} tabIndex={-1}>Saved fight removed</h3>
      <p>This fight was removed from the journal. Your draft is still available to review.</p>
    </div>}
    {conflicts.length > 0 && !removed && <div className="fight-draft-recovery">
      <h3 ref={reviewHeading} tabIndex={-1}>Fight edits conflict</h3>
      <p>Another tab saved different values. Choose which value to keep for each field.</p>
      {conflicts.map(conflict => <fieldset key={conflict.field} className="fight-conflict-options" disabled={saving}>
        <legend>{outcomeFieldNames[conflict.field]}</legend>
        {(['saved', 'draft'] as const).map(use => <label key={use} className="fight-conflict-choice">
          <input type="radio" name={conflict.field} checked={decisions[conflict.field]?.use === use} onChange={() => {
            setDecisions(previous => ({ ...previous, [conflict.field]: { saved: conflict.saved, use } }))
          }} />
          <span><strong>{use === 'saved' ? 'Saved value' : 'Your draft'}</strong>
            <span className="fight-conflict-value">{formatConflictValue(conflict.field, conflict[use])}</span></span>
        </label>)}
      </fieldset>)}
    </div>}
    <fieldset className="fight-outcome-fields" disabled={saving || removed}>
      <div className="fight-form-pair">
        <label>Map or area<input ref={node => {
          if (node && focusEditor.current) {
            focusEditor.current = false
            if (removed) reviewHeading.current?.focus()
            else node.focus()
          }
        }} value={draft.mapName} maxLength={160} onChange={event => setField('mapName', event.target.value)} /></label>
        <label>Game version<input value={draft.gameVersion} maxLength={64} onChange={event => setField('gameVersion', event.target.value)} /></label>
        <label>Boss name<input value={draft.boss} maxLength={160} onChange={event => setField('boss', event.target.value)} /></label>
        <label>Boss killed<select value={draft.bossStatus} onChange={event => setField('bossStatus', event.target.value as EntryDraft['bossStatus'])}>
          <option value="unknown">Unconfirmed</option><option value="killed">Killed</option><option value="not-killed">Not killed</option>
        </select></label>
      </div>
      <label>Invocation preview in game<textarea value={draft.gamePreview} maxLength={1800} rows={2} onChange={event => setField('gamePreview', event.target.value)} /></label>
      <label>Loot observed<select value={draft.lootStatus} onChange={event => setField('lootStatus', event.target.value as EntryDraft['lootStatus'])}>
        <option value="unchecked">Not checked</option><option value="none">Checked · none observed</option><option value="items">Checked · loot observed</option>
      </select></label>
      {draft.lootStatus === 'items' && <label>Items and quantities<textarea value={draft.lootItems} maxLength={1800} rows={3} required onChange={event => setField('lootItems', event.target.value)} /></label>}
    </fieldset>
    <div className="fight-form-actions">
      {!removed && <button type="submit" className="primary-button" disabled={saving
        || (draft.lootStatus === 'items' && !draft.lootItems.trim())
        || conflicts.some(({ field }) => !decisions[field])}>{saving ? 'Saving…' : conflicts.length ? 'Save resolved outcome' : 'Save fight outcome'}</button>}
      {pending && <button type="button" disabled={saving} onClick={discard}>Discard edits</button>}
    </div>
  </form>
}

function BackupForm({ control }: { control: FightJournalControl }) {
  const input = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<{ base: Journal; backup: Journal } | null>(null)
  const [reading, setReading] = useState(false)
  const [importing, setImporting] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const plan = pending ? planFightJournalImport(pending.base, pending.backup) : null
  const hasChanges = plan && !!(plan.fightsAdded || plan.progressAdded || plan.goalAdded)
  const hasConflicts = plan && !!(plan.fightConflicts || plan.progressConflicts || plan.goalConflict)
  const overlapsDraft = pending && Object.keys(control.drafts).some(id =>
    !pending.base.entries.some(row => row.invocation.id.toLowerCase() === id.toLowerCase())
    && pending.backup.entries.some(row => row.invocation.id.toLowerCase() === id.toLowerCase()))

  function exportBackup() {
    setMessage(''); setError('')
    try {
      const backup = createFightJournalBackup(loadFightJournal(window.localStorage))
      downloadJson(backup, 'fate-collector-fight-journal.json')
    } catch {
      setError('The saved fight journal could not be exported.')
    }
  }

  async function previewBackup(file: File) {
    setReading(true); setPending(null); setMessage(''); setError('')
    try {
      const backup = await readFightJournalBackup(file)
      setPending({ base: loadFightJournal(window.localStorage), backup })
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The fight journal backup could not be opened.')
    } finally {
      setReading(false)
    }
  }

  async function importBackup() {
    if (!pending || !plan || !hasChanges || overlapsDraft || importing) return
    setError('')
    setImporting(true)
    let changedSincePreview = false
    const saved = await control.update(latest => {
      changedSincePreview = JSON.stringify(latest) !== JSON.stringify(pending.base)
      return changedSincePreview ? latest : plan.journal
    })
    setImporting(false)
    if (!saved) {
      setError('The import could not be saved. Your previous fights and challenge progress are preserved.')
    } else if (changedSincePreview) {
      setPending(null)
      setError('The local journal changed while this backup was open. Choose the file again to review the current import.')
    } else {
      setPending(null)
      setMessage(hasConflicts ? 'Backup imported. Your local values were kept for conflicts.' : 'Fight journal backup imported.')
    }
  }

  return <div className="fight-backup">
    <p className="hint">The JSON includes saved fight outcomes, your selected league goal and confirmed challenge progress. It stays on this device until you move the file.</p>
    <div className="fight-backup-actions">
      <button type="button" onClick={exportBackup} disabled={reading || importing}>Export fight journal</button>
      <button type="button" onClick={() => input.current?.click()} disabled={reading || importing}>Choose fight journal backup</button>
      <input ref={input} type="file" hidden aria-label="Fight journal backup file" accept=".json,application/json" onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void previewBackup(file)
      }} />
    </div>
    {reading && <p role="status">Reading backup…</p>}
    {plan && <div className="fight-backup-preview">
      <h3>Import preview</h3>
      <p>{plan.fightsAdded} new {plan.fightsAdded === 1 ? 'fight' : 'fights'} and {plan.progressAdded} new challenge progress {plan.progressAdded === 1 ? 'value' : 'values'}.{plan.goalAdded && ' The backup’s league goal will be selected.'}</p>
      {hasConflicts && <p>Local values will be kept for {[
        plan.fightConflicts > 0 && `${plan.fightConflicts} conflicting ${plan.fightConflicts === 1 ? 'fight' : 'fights'}`,
        plan.progressConflicts > 0 && `${plan.progressConflicts} conflicting challenge progress ${plan.progressConflicts === 1 ? 'value' : 'values'}`,
        plan.goalConflict && 'the selected league goal',
      ].filter(Boolean).join(', ')}. Keep the original backup to retain those versions.</p>}
      {overlapsDraft ? <p role="alert">This backup includes the fight you are editing. Close the backup panel and save your outcome before importing.</p> : hasChanges
        ? <button type="button" className="primary-button" disabled={importing} onClick={() => void importBackup()}>{importing ? 'Importing…' : hasConflicts ? 'Import data without conflicts' : 'Import fight journal'}</button>
        : <p>There is no new data to import.</p>}
    </div>}
    {error && <p role="alert" className="field-error">{error}</p>}
    {message && <p role="status">{message}</p>}
  </div>
}

export function FightJournal({ control, latest }: { control: FightJournalControl; latest: InvocationSnapshot | null }) {
  const panel = useRef<DetailPanelHandle>(null)
  const [selected, setSelected] = useState<{ id: string; latestId?: string } | null>(null)
  const [open, setOpen] = useState(false)
  const [backupOpen, setBackupOpen] = useState(false)
  const [savedId, setSavedId] = useState('')
  const entries = control.journal?.entries ?? []
  const latestDraft = latest && control.drafts[latest.id.toLowerCase()]
  const unsaved = latest && !latestDraft?.base && !entries.some(entry => entry.invocation.id.toLowerCase() === latest.id.toLowerCase()) ? latest : null
  const previousDrafts = Object.values(control.drafts).filter(({ invocation }) =>
    invocation.id !== unsaved?.id && !entries.some(row => row.invocation.id.toLowerCase() === invocation.id.toLowerCase()))
  const choices = [
    ...(unsaved ? [{ invocation: unsaved, label: 'Latest invocation · outcome unsaved' }] : []),
    ...previousDrafts.map(({ invocation, base }) => ({
      invocation,
      label: (invocation.mapName || invocation.inputs[0].name || 'Unnamed fight') + (base ? ' · fight removed' : ' · outcome unsaved'),
    })),
    ...entries.map(({ invocation, outcome }) => ({
      invocation,
      label: new Date(invocation.invokedAt).toLocaleString() + ' · ' + (outcome.mapName || outcome.boss || invocation.inputs[0].name || 'Unnamed fight'),
    })),
  ]
  const selectedId = selected?.latestId === latest?.id ? selected?.id : undefined
  const recoveredChoice = choices.find(choice => control.drafts[choice.invocation.id.toLowerCase()]?.recovered)
  const invocation = (choices.find(choice => choice.invocation.id === selectedId) ?? recoveredChoice ?? choices[0])?.invocation
  const savedEntry = entries.find(row => row.invocation.id.toLowerCase() === invocation?.id.toLowerCase())
  function select(id: string) {
    setSelected({ id, latestId: latest?.id })
  }

  return <div className="fight-journal-action">
    <DetailPanel ref={panel} className="fight-journal" title="Fight journal" triggerLabel={unsaved ? 'Log fight outcome' : 'Fight journal'} onOpenChange={setOpen}>
      {control.journal && <p className="hint">{invocation ? 'Save what you observed. All encounter details are optional.' : 'After recording an invocation, you can log the boss and loot here.'}</p>}
      {open && control.journal && invocation && <>
        {choices.length > 1 && <label>Fight<select value={invocation.id} disabled={control.savingOutcome} onChange={event => select(event.target.value)}>
          {choices.map(choice => <option key={choice.invocation.id} value={choice.invocation.id}>{choice.label}{control.drafts[choice.invocation.id.toLowerCase()]?.recovered && ' · draft to resume'}</option>)}
        </select></label>}
        <OutcomeForm key={invocation.id} control={control} invocation={invocation} entry={savedEntry}
          onSelect={() => select(invocation.id)} onSave={close => {
            setSavedId(invocation.id)
            if (close) {
              setSelected(null)
              panel.current?.close()
            }
          }} />
      </>}
      {open && control.journal && <DetailPanel className="fight-backup-panel" title="Fight journal backup" triggerLabel="Back up or restore" onOpenChange={setBackupOpen}>
        {backupOpen && <BackupForm control={control} />}
      </DetailPanel>}
      {open && control.draftError && <p role="alert" className="field-error">{control.draftError}</p>}
      {open && control.error && <p role="alert" className="field-error">{control.error}</p>}
    </DetailPanel>
    {!open && control.draftError && <p role="alert" className="field-error">{control.draftError}</p>}
    {!open && control.error && <p role="alert" className="field-error">{control.error}</p>}
    {!unsaved && !control.drafts[savedId.toLowerCase()] && entries.some(entry => entry.invocation.id === savedId) && <p role="status" className="hint">Fight outcome saved locally.</p>}
  </div>
}
