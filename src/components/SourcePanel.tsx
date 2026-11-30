import { DetailPanel } from './DetailPanel'
import { useRef } from 'react'
import type { Evidence, Offer } from '../../shared/schema'
import { hasNewerHelper, HELPER_RELEASE } from '../lib/helper-version'
import { AREA_CATEGORY_LABELS } from '../../shared/area-context'
import { AppIcon } from './AppIcon'
import { isDesktop } from '../lib/desktop'

interface Props { evidence: Evidence | null; automatic?: boolean; compact?: boolean; onPick: () => void; onFiles: (files: File[]) => void }
export function SourcePanel({ evidence, automatic = false, compact = false, onPick, onFiles }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const desktop = isDesktop()
  return <section className={`panel source-panel${compact ? ' compact-source' : ''}`} aria-labelledby="source-heading">
    <h2 id="source-heading">Your capture</h2>
    {!desktop && hasNewerHelper(evidence?.helperVersion) && <aside className="helper-update" aria-label="Windows helper update">
      <strong>Newer Windows helper available</strong>
      <p>This capture used version {evidence?.helperVersion}.</p>
      <p>{HELPER_RELEASE.highlights[0]}</p>
      <a href="/downloads/fate-collector-helper.zip" download>Download helper {HELPER_RELEASE.version}</a>
      <DetailPanel title={<>What's new and how to update</>}>
        <ul>{HELPER_RELEASE.highlights.map(note => <li key={note}>{note}</li>)}</ul>
        <p>Exit the running helper, replace its program files and start it again. Keep your captures, symbol-reports and fate-collector.ini.</p>
      </DetailPanel>
    </aside>}
    <div className={`dropzone ${evidence ? 'has-image' : ''}`} onDragOver={event => event.preventDefault()} onDrop={event => {
      event.preventDefault()
      const files = Array.from(event.dataTransfer.files)
      if (files.length) onFiles(files)
    }}>
      {evidence ? <>
        <button className="evidence-button" onClick={() => dialog.current?.showModal()} aria-label="Enlarge source screenshot"><img src={evidence.imageDataUrl} alt="Captured Fate offer" /></button>
        <div className="evidence-caption"><span>Select image to enlarge</span><button className="text-button" onClick={onPick}>Replace</button></div>
      </> : compact ? <>
        <AppIcon name="capture" />
        {automatic ? <strong>{desktop ? 'Watching for Fate offers' : 'Waiting for F9 capture'}</strong> : <button className="outline-button" onClick={onPick}>Import capture</button>}
        {!automatic && <><small className="mouse-keyboard-guidance">or paste with Ctrl+V</small><p className="touch-guidance">Choose a screenshot or helper JSON file.</p></>}
      </> : <>
        <svg className={automatic ? 'upload-icon' : 'upload-icon mouse-keyboard-guidance'} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M16 22V4m-7 7 7-7 7 7M5 20v7h22v-7" /></svg>
        {automatic ? <>
          <strong>{desktop ? 'Waiting for your next Fate offer' : 'Waiting for your next F9 capture'}</strong>
          <p>{desktop ? 'Calibrate once with F6/F7 and keep the whole Fate panel visible. F9 captures manually.' : 'Keep the whole Fate offer visible in game.'}</p>
        </> : <>
          <strong className="mouse-keyboard-guidance">Paste your capture with Ctrl+V</strong>
          <p className="mouse-keyboard-guidance">Or drop a helper file or screenshot here</p>
          <button className="outline-button" onClick={onPick}>Import capture</button>
          <p className="touch-guidance">Choose a screenshot or helper JSON file.</p>
        </>}
      </>}
    </div>
    {evidence?.visualRecognition && <DetailPanel className="visual-review" title={<>Image recognition · {evidence.visualRecognition.status === 'candidates' ? 'check suggestions' : 'no supported suggestions'}</>}><p className="hint">Recognition runs locally. The tooltip catalog covers some icons; check every suggested meaning and reward kind against your game.</p>{evidence.visualRecognition.warnings.map(warning => <p className="hint" key={warning}>{warning}</p>)}</DetailPanel>}
    <dialog ref={dialog} className="evidence-dialog" aria-labelledby="evidence-heading"><div className="dialog-heading"><h2 id="evidence-heading">Source evidence</h2><button onClick={() => dialog.current?.close()}>Close</button></div>{evidence && <img src={evidence.imageDataUrl} alt="Full size source evidence" />}</dialog>
  </section>
}

interface DetailsProps { evidence: Evidence | null; offer: Offer; onChange: (patch: Partial<Offer>) => void }
export function CaptureDetails({ evidence, offer, onChange }: DetailsProps) {
  return <section className="panel" aria-labelledby="details-heading">
    <h2 id="details-heading">Capture details</h2>
    <div className="review-controls"><label>Review status<select value={offer.reviewed ? offer.completeness : 'unverified'} onChange={event => {
      const completeness = event.target.value as Offer['completeness']
      onChange({ completeness, reviewed: completeness !== 'unverified' })
    }}><option value="unverified">Not checked yet</option><option value="partial">Checked — some offered cards are missing</option><option value="complete">Checked — all offered cards are included</option></select></label></div>
    <DetailPanel className="disclosure" title={<>Original OCR text</>}>
      <p className="hint">This is the original local OCR evidence. Card edits do not alter it.</p>
      <pre className="ocr-text">{evidence?.ocrText || 'No OCR text available. The Windows helper reads text locally; a plain screenshot is preserved without automatic recognition.'}</pre>
    </DetailPanel>
      <div className="context-fields">
        <label>Game version<input value={offer.gameVersion} maxLength={64} onChange={e => onChange({ gameVersion: e.target.value })} /></label>
        <label>Area category<select value={offer.areaCategory ?? 'unknown'} onChange={e => onChange({ areaCategory: e.target.value as Offer['areaCategory'] })}>{Object.entries(AREA_CATEGORY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Area<input value={offer.area} maxLength={160} placeholder="Unknown" onChange={e => onChange({ area: e.target.value })} /></label>
        <label>Area level<input type="number" min={1} max={100} value={offer.areaLevel ?? ''} placeholder="Unknown" onChange={e => onChange({ areaLevel: e.target.value ? Number(e.target.value) : null })} /></label>
        <label>Origin<select value={offer.origin} disabled={offer.source === 'example'} onChange={e => onChange({ origin: e.target.value as Offer['origin'] })}><option value="test">Test / showcase</option><option value="live">Live game</option></select></label>
        <label>Encounter number<input type="number" min={1} max={10000} value={offer.encounterNumber} onChange={e => onChange({ encounterNumber: Number(e.target.value) })} /></label>
      </div>
      <p className="hint area-context">{offer.captureContext?.area
        ? `Detected from game log: ${AREA_CATEGORY_LABELS[offer.captureContext.area.category]}${offer.captureContext.area.areaId ? ` · ${offer.captureContext.area.areaId}` : ''}. You can correct the category above.`
        : 'No automatic area context in this capture. Choose a category if known.'}</p>
      <label className="notes-field">Notes<textarea rows={2} maxLength={4000} value={offer.notes} placeholder="Anything unusual about this capture" onChange={e => onChange({ notes: e.target.value })} /></label>
      <p className="hint">Offer ID: <span className="mono">{offer.id}</span></p>
  </section>
}
