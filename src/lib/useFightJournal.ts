import { useEffect, useRef, useState } from 'react'
import {
  journalStorageKey, loadFightDrafts, loadFightJournal, prepareFightSave, removeFightEntry, saveFightDrafts, saveFightJournal,
  updateFightJournal, withFightJournalWrite, type EntryDraft, type FightConflictChoices, type FightDraft, type FightJournal,
  type FightOutcome, type InvocationSnapshot,
} from './fight-journal'

type DraftRecord = FightDraft & { recovered: boolean }
type DraftState = { drafts: Record<string, DraftRecord>; error: string | null }

const readJournalError = 'The saved fight journal could not be opened.'
const writeJournalError = 'The fight journal could not be saved. Your previous entries are preserved.'

function readDraftState(): DraftState {
  try {
    const drafts = Object.fromEntries(loadFightDrafts(window.sessionStorage).map(draft =>
      [draft.invocation.id.toLowerCase(), { ...draft, recovered: true }]))
    return { drafts, error: null }
  } catch {
    return { drafts: {}, error: 'Fight drafts could not be opened for this tab.' }
  }
}

export function useFightJournal() {
  const [draftState, setDraftState] = useState(readDraftState)
  const currentDrafts = useRef(draftState.drafts)
  const queuedOutcomeWrites = useRef(0)
  const [savingOutcome, setSavingOutcome] = useState(false)

  function startOutcomeWrite() {
    queuedOutcomeWrites.current++
    setSavingOutcome(true)
  }

  function finishOutcomeWrite() {
    queuedOutcomeWrites.current--
    setSavingOutcome(queuedOutcomeWrites.current > 0)
  }
  const [state, setState] = useState(() => {
    try { return { journal: loadFightJournal(window.localStorage), error: null as string | null } }
    catch { return { journal: null, error: readJournalError } }
  })

  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (event.key !== null && event.key !== journalStorageKey) return
      try { setState({ journal: loadFightJournal(window.localStorage), error: null }) }
      catch { setState(previous => ({ ...previous, error: readJournalError })) }
    }
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [])

  function replaceDrafts(drafts: DraftState['drafts']) {
    currentDrafts.current = drafts
    try {
      saveFightDrafts(window.sessionStorage, Object.values(drafts).map(({ invocation, base, fields }) => ({ invocation, base, fields })))
      setDraftState({ drafts, error: null })
    } catch {
      setDraftState({ drafts, error: 'Fight draft storage is unavailable. Keep this tab open to retain your current edits.' })
    }
  }

  function editDraft(invocation: InvocationSnapshot, base: FightOutcome | null, fields: EntryDraft) {
    const id = invocation.id.toLowerCase()
    const previous = currentDrafts.current[id]
    replaceDrafts({ ...currentDrafts.current, [id]: {
      invocation: previous?.invocation ?? invocation, base: previous ? previous.base : base, fields, recovered: false,
    } })
  }

  function resumeDraft(id: string) {
    const key = id.toLowerCase()
    const draft = currentDrafts.current[key]
    if (!draft) return
    const drafts = { ...currentDrafts.current, [key]: { ...draft, recovered: false } }
    currentDrafts.current = drafts
    setDraftState(previous => ({ ...previous, drafts }))
  }

  function discardDraft(id: string) {
    const key = id.toLowerCase()
    const drafts = { ...currentDrafts.current }
    if (!Object.hasOwn(drafts, key)) return
    delete drafts[key]
    replaceDrafts(drafts)
  }

  async function write<T>(operation: () => T, error = writeJournalError): Promise<T | null> {
    try { return await withFightJournalWrite(operation) }
    catch {
      const message = navigator.locks ? error : 'This browser cannot coordinate fight journal changes. Open Fate Collector in an up-to-date browser over HTTPS to save.'
      setState(previous => ({ ...previous, error: message }))
      return null
    }
  }

  async function update(change: (journal: FightJournal) => FightJournal): Promise<boolean> {
    const result = await write(() => {
      setState({ journal: updateFightJournal(window.localStorage, change), error: null })
      return true
    })
    return result ?? false
  }

  async function saveOutcome(invocation: InvocationSnapshot, base: FightOutcome | null, outcome: FightOutcome, choices: FightConflictChoices) {
    if (queuedOutcomeWrites.current > 0) return null
    const id = invocation.id.toLowerCase()
    const submitted = currentDrafts.current[id]
    startOutcomeWrite()
    try {
      return await write(() => {
        const latest = loadFightJournal(window.localStorage)
        const result = prepareFightSave(latest, invocation, base, outcome, choices)
        const journal = result.status === 'saved' && result.journal !== latest
          ? saveFightJournal(window.localStorage, result.journal) : latest
        setState({ journal, error: null })
        if (result.status === 'saved' && currentDrafts.current[id] === submitted) discardDraft(id)
        return result
      })
    } finally {
      finishOutcomeWrite()
    }
  }

  async function undoInvocation(id: string, isCurrent: () => boolean, finish: () => void) {
    startOutcomeWrite()
    try {
      await write(() => {
        if (!isCurrent()) return
        const journal = updateFightJournal(window.localStorage, latest => removeFightEntry(latest, id))
        discardDraft(id)
        setState({ journal, error: null })
        finish()
      }, 'Could not undo the fight outcome. Try Undo again when local storage is available.')
    } finally {
      finishOutcomeWrite()
    }
  }

  return { ...state, drafts: draftState.drafts, draftError: draftState.error, savingOutcome,
    editDraft, resumeDraft, discardDraft, update, saveOutcome, undoInvocation }
}

export type FightJournalControl = ReturnType<typeof useFightJournal>
