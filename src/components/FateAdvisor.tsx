import { DetailPanel, type DetailPanelHandle } from './DetailPanel'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { getAdvisorGoals, normalizeRewardLabel, planInvocation, recommendFates, MAX_COLLECTED_FATES,
  type AdvisorGoal, type InvocationLimit, type InvocationPlan } from '../../shared/advisor'
import { planningExclusions } from '../../shared/planning-filters'
import type { FateCard, Offer } from '../../shared/schema'
import { LazyOfferEditor } from './LazyOfferEditor'
import { OfferPreview } from './OfferPreview'
import { offerBelongsToMap, workspaceInvocationLimit, type AdvisorWorkspace } from '../lib/advisor-workspace'
import { cardReviewReasons } from '../lib/card-review'
import { SolverControls, type SolverSettingsControl } from './SolverControls'
import { PortfolioAdvice } from './PortfolioAdvice'
import { FateArtwork, GainMark, InvocationSequence, RewardStrip, RewardSymbol, ThirdSlotPreview, TierMark } from './DecisionVisuals'
import { AppIcon } from './AppIcon'
import { BuildWarnings } from './BuildWarnings'
import { RecordInvocation } from './RecordInvocation'
import { selectedRewardGoal } from '../lib/solver-settings'
import { FightJournal } from './FightJournal'
import { LeagueChallenge } from './LeagueChallenge'
import type { InvocationAction } from '../lib/fight-journal'
import type { FightJournalControl } from '../lib/useFightJournal'
import type { SolverPlan } from '../../shared/solver'
import { VISCERA_COMPANION_PATCH_URL } from '../../shared/viscera'
const goalKey = (goal: AdvisorGoal) => `${goal.kind}:${normalizeRewardLabel(goal.label)}`
const cardName = (card: FateCard | undefined) => card?.name.trim() || 'Unnamed Fate'

function PlanDetails({ plan, cards, collected, goal, limit }: { limit: InvocationLimit; plan: InvocationPlan; cards: FateCard[]; collected: FateCard[]; goal: AdvisorGoal }) {
  return <div className="advisor-plan">
    <InvocationSequence limit={limit} plan={plan} cards={cards} collected={collected} />
    <div className="plan-result"><RewardSymbol label={goal.label} /><strong>{plan.targetCount}{goal.kind === 'combo' && <span>/{plan.threshold ?? '?'}</span>}</strong><div><span>{goal.label} icons</span>{goal.kind === 'combo' && <small>{plan.threshold === null ? 'Activation unresolved' : plan.activated ? 'Combo ready' : 'Combo incomplete'}</small>}</div></div>
    {plan.warnings.length > 0 && <DetailPanel className="plan-notes" title="Plan limitations"><ul className="advisor-warnings">{plan.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul></DetailPanel>}
  </div>
}

interface Props {
  solverControl: SolverSettingsControl
  offer: Offer
  workspace: AdvisorWorkspace
  onChange: (workspace: AdvisorWorkspace, invocation?: InvocationAction) => void
  outcomes: FightJournalControl
  onEditOffer: (cardId?: string) => void
  onAddManual: () => void
  busy: boolean
  needsMapConfirmation: boolean
  onUseOffer: () => void
  source: ReactNode
  saved: boolean
  automatic: boolean
  savedOffers: Offer[]
}
export function FateAdvisor({ offer, workspace, onChange, onEditOffer, onAddManual, busy, needsMapConfirmation, onUseOffer, source, saved, automatic, savedOffers, solverControl, outcomes }: Props) {
  const { collection, mode, sources } = workspace
  const goal = selectedRewardGoal(solverControl.settings, workspace.goal)
  const portfolioMode = solverControl.settings.mode === 'portfolio' || solverControl.settings.profile.objective === 'viscera'
  const filters = useMemo(() => ({ ...solverControl.settings.profile, excludedCardIds: workspace.excludedCardIds }), [solverControl.settings.profile, workspace.excludedCardIds])
  const collectionEditor = useRef<DetailPanelHandle>(null)
  const priorities = useRef<DetailPanelHandle>(null)
  const reviewList = useRef<DetailPanelHandle>(null)
  const [manualEntry, setManualEntry] = useState(false)
  const [collectionReview, setCollectionReview] = useState<{ cardId: string; sequence: number } | null>(null)
  const mapReady = !!workspace.map && !needsMapConfirmation
  const offerReady = mapReady && offerBelongsToMap(workspace, offer.id)
  const limit = workspaceInvocationLimit(workspace, offer)
  const lastOffer = workspace.lastOfferId === offer.id
  const goals = getAdvisorGoals([...offer.cards, ...collection.cards])
  for (const row of solverControl.settings.definitions) if (!goals.some(goal => goalKey(goal) === goalKey(row))) goals.push({ kind: row.kind, label: row.label })
  if (goal && !goals.some(option => goalKey(option) === goalKey(goal))) goals.unshift(goal)
  const recommendations = useMemo(() => !portfolioMode && goal && mode === 'offer' && offerReady ? recommendFates(offer.cards, collection.cards, goal, filters, lastOffer, limit) : null, [offer.cards, collection.cards, goal, mode, offerReady, portfolioMode, filters, lastOffer, limit])
  const invocation = useMemo(() => !portfolioMode && goal && mode === 'invoke' && mapReady ? planInvocation(collection.cards, goal, filters, limit) : null, [collection.cards, goal, mode, mapReady, portfolioMode, filters, limit])
  const result = mode === 'offer' ? recommendations : invocation
  const allCards = [...collection.cards, ...offer.cards]
  const excluded = planningExclusions(allCards, filters)
  const alreadyCollected = workspace.usedOfferIds.includes(offer.id) || collection.cards.some(card => sources[card.id] === offer.id || offer.cards.some(offered => offered.id === card.id))
  const chosen = collection.cards.find(card => sources[card.id] === offer.id)
  const reviewCards = [
    ...(mode === 'offer' && !alreadyCollected ? offer.cards.map(card => ({ card, collected: false })) : []),
    ...collection.cards.map(card => ({ card, collected: true })),
  ].map(item => ({ ...item, reasons: cardReviewReasons(item.card) })).filter(item => item.reasons.length)
  const nextReview = reviewCards[0]
  const featuredId = !alreadyCollected && recommendations?.recommendedCardIds.length === 1 ? recommendations.recommendedCardIds[0] : null
  const outcomeState = mode === 'offer' && alreadyCollected ? 'complete' : result?.status === 'ready' ? 'ready' : result?.status === 'provisional' ? 'provisional' : 'neutral'
  function reviewCard(cardId: string, collected: boolean) {
    reviewList.current?.close()
    if (!collected) { onEditOffer(cardId); return }
    if (collectionEditor.current) collectionEditor.current.show()
    setCollectionReview(previous => ({ cardId, sequence: (previous?.sequence ?? 0) + 1 }))
  }
  const corrections = collection.cards.flatMap(card => {
    const source = savedOffers.find(item => item.id === sources[card.id])
    const corrected = source?.cards.find(item => item.id === card.id)
    return corrected && JSON.stringify(corrected) !== JSON.stringify(card) ? [{ card, corrected }] : []
  })
  function completeInvocation(plan: SolverPlan | InvocationPlan | { cardIds: string[] }) {
    if (!mapReady || busy || !plan.cardIds.length || plan.cardIds.length > limit || !plan.cardIds.every(id => collection.cards.some(card => card.id === id))) return
    const sameArea = [offer, ...savedOffers.filter(record => plan.cardIds.some(id => sources[id] === record.id))]
      .filter(record => record.origin === 'live' && offerBelongsToMap(workspace, record.id))
    const knownVersion = sameArea.find(record => record.gameVersion.trim() && !['unknown', '3.30 preview'].includes(record.gameVersion.trim()))
    const model = 'rewards' in plan ? plan.rewards.map(reward => {
      if (!reward.label || reward.kind === 'unknown') return 'Unidentified reward'
      if (reward.count === null || reward.uncertain) return `${reward.label} (unresolved)`
      return reward.kind === 'combo' ? `${reward.label} (${reward.activated ? 'active' : 'inactive'})` : `${reward.label} (${reward.count} icon units)`
    }).join(' · ') : 'targetCount' in plan && goal ? `${goal.label} (${plan.targetCount} icon units${goal.kind === 'combo' ? plan.activated ? ', combo active' : ', combo inactive' : ''})` : ''
    const merge = 'merges' in plan && plan.merges.length ? ` · Tier ${plan.merges[0].outputTier - 1} pair merges into Tier ${plan.merges[0].outputTier}` : ''
    const triple = 'triples' in plan && plan.triples?.length ? ' · Three-copy invocation' : ''
    const modeledPreview = model || merge || triple ? `Advisor preview · ${model}${merge}${triple}`.slice(0, 1800) : ''
    const usedOfferIds = [...new Set([...workspace.usedOfferIds, ...plan.cardIds.flatMap(id => sources[id] ? [sources[id]] : [])])]
    onChange({ ...workspace, usedOfferIds, collection: { ...collection, cards: collection.cards.filter(card => !plan.cardIds.includes(card.id)) }, sources: Object.fromEntries(Object.entries(sources).filter(([id]) => !plan.cardIds.includes(id))) }, {
      cardIds: plan.cardIds,
      mapName: sameArea.find(record => record.area.trim())?.area ?? '',
      gameVersion: knownVersion?.gameVersion ?? '',
      modeledPreview,
    })
  }
  function collect(card: FateCard) {
    if (alreadyCollected || excluded.has(card.id) || collection.cards.length >= MAX_COLLECTED_FATES || busy || !offerReady) return
    onChange({ ...workspace, collection: { ...collection, cards: [...collection.cards, structuredClone(card)] }, sources: { ...sources, [card.id]: offer.id } })
  }
  function toggleExcluded(cardId: string) {
    onChange({ ...workspace, excludedCardIds: workspace.excludedCardIds.includes(cardId)
      ? workspace.excludedCardIds.filter(id => id !== cardId) : [...workspace.excludedCardIds, cardId] })
  }
  const empty = !offer.cards.length && (!collection.cards.length || manualEntry) && !offer.captureId
  const challenges = <LeagueChallenge limit={limit} control={outcomes} mode={mode} mapReady={mapReady}
    offered={offerReady && !alreadyCollected ? offer.cards : []} collected={collection.cards} profile={solverControl.settings.profile}
    excludedCardIds={workspace.excludedCardIds} confirmedOmenMap={workspace.confirmedOmenMap}
    onConfirmOmenMap={map => { if (mapReady) onChange({ ...workspace, confirmedOmenMap: map }) }} />
  const fightJournal = <FightJournal control={outcomes} latest={workspace.lastInvocation} />
  const collectedEditor = <>
    <label>Planning area<select value={workspace.planningAreaOverride ?? 'auto'} onChange={event => {
      const category = event.target.value
      onChange({ ...workspace, planningAreaOverride: category === 'campaign' || category === 'map' ? category : null })
    }}>
      <option value="auto">Use offer context</option><option value="campaign">Campaign (2 slots)</option><option value="map">Map (3 slots)</option>
    </select></label>
    <LazyOfferEditor solverControl={solverControl} offer={collection} purpose="collection" reviewRequest={collectionReview}
      onChange={patch => onChange({ ...workspace, collection: { ...collection, ...patch } })} />
  </>
  // Lead with the next data check only beside advice; while reviewing an offer the cards come first.
  const reviewFirst = mapReady && (mode === 'invoke' || offerReady)
  const reviewSection = nextReview && <section className="advisor-review" aria-label="Data to check"><div className="review-next"><div><strong>{reviewCards.length} {reviewCards.length === 1 ? 'card needs' : 'cards need'} a check</strong><p>{cardName(nextReview.card)}{nextReview.collected ? ' · collected' : ''}: {nextReview.reasons.join(' · ')}</p></div><button onClick={() => reviewCard(nextReview.card.id, nextReview.collected)}>Review {cardName(nextReview.card)}</button></div>{reviewCards.length > 1 && <DetailPanel ref={reviewList} title={<>See the other {reviewCards.length - 1} {reviewCards.length === 2 ? 'card' : 'cards'}</>}><ul>{reviewCards.slice(1).map(({ card, collected, reasons }) => <li key={`${collected}:${card.id}`}><div><strong>{cardName(card)}{collected ? ' · collected' : ''}</strong><span>{reasons.join(' · ')}</span></div><button onClick={() => reviewCard(card.id, collected)}>Review {cardName(card)}</button></li>)}</ul></DetailPanel>}</section>
  const rewardSettings = <DetailPanel trigger={mapReady} ref={priorities} className="reward-settings" autoOpen={!!solverControl.error} title={<>Reward priorities<span className="summary-detail">{portfolioMode ? `${solverControl.settings.profile.goals.length} priorities` : goal?.label || 'Choose a reward'}</span></>}>
    {!portfolioMode && <label className="reward-goal">Reward goal<select value={goal ? goalKey(goal) : ''} onChange={event => solverControl.change({ ...solverControl.settings, singleGoal: goals.find(option => goalKey(option) === event.target.value) ?? null })}>
      <option value="">Select a reward</option>{goals.map(option => <option key={goalKey(option)} value={goalKey(option)}>{option.label} · {option.kind === 'combo' ? 'Combo' : 'Regular'}</option>)}
    </select></label>}
    <SolverControls control={solverControl} availableGoals={goals} />
  </DetailPanel>
  const manualAction = empty
    ? <div className="manual-entry-action"><button className="primary-button" onClick={onAddManual}><AppIcon name="plus" />Add Fate manually</button><p>Choose by name or picture. No helper needed.</p></div>
    : <button className="outline-button manual-entry-button" onClick={onAddManual}><AppIcon name="plus" />Add Fate manually</button>
  if (empty) return <div className={`capture-start ${busy ? 'is-busy' : ''}`} aria-busy={busy} inert={busy}>
    <div className="capture-intro"><h2 id="advisor-heading" tabIndex={-1}>Bring your next offer into focus.</h2><p>Add your Fates or import a capture. Compare rewards and choose.</p></div>
    {manualAction}
    {source}
    <p className="capture-start-note mouse-keyboard-guidance">Use the Windows helper for local text recognition, or keep a screenshot as evidence.</p>
    <div className="secondary-tools">
      <DetailPanel className="reward-settings" autoOpen={!!solverControl.error} title="Reward priorities"><SolverControls control={solverControl} availableGoals={goals} /></DetailPanel>
      {challenges}
      {fightJournal}
    </div>
    {mapReady && <DetailPanel deferContent className="collection-editor" title="Edit collected cards" onOpenChange={setManualEntry}>{collectedEditor}</DetailPanel>}
  </div>
  return <div className={`collector-grid map-layout ${busy ? 'is-busy' : ''}`} aria-busy={busy} inert={busy}>
      <section className="panel advisor-main" aria-labelledby="advisor-heading">
        <div className="decision-toolbar">
          <h2 id="advisor-heading" className="sr-only" tabIndex={-1}>Choose & invoke</h2>
          {mapReady ? <div className="decision-switch" role="group" aria-label="Decision"><button aria-pressed={mode === 'offer'} onClick={() => onChange({ ...workspace, mode: 'offer' })}><AppIcon name="cards" />Choose a Fate</button><button aria-pressed={mode === 'invoke'} onClick={() => onChange({ ...workspace, mode: 'invoke' })}><AppIcon name="arrow" />Plan invocation</button></div> : <h2>Review this offer</h2>}
          {!mapReady && <button className="manual-add-compact" aria-label="Add Fate manually" onClick={onAddManual}><AppIcon name="plus" /><span>Add Fate</span></button>}
          <button className="text-button edit-current" aria-label="Edit current offer" title="Edit current offer" onClick={() => onEditOffer()}><AppIcon name="tools" /><span>Edit offer</span></button>
        </div>
        {mapReady ? <div className="decision-tools">{manualAction}{rewardSettings}{challenges}</div> : rewardSettings}
        {mapReady && mode === 'offer' && !offerReady && offer.cards.length > 0 && <div className="map-offer-confirmation"><strong>Is this offer from your current area?</strong><p>New imports and folder captures need confirmation before they affect advice.</p><button className="outline-button" onClick={onUseOffer}>Use this offer in current area</button></div>}
        {!workspace.map && offer.cards.length > 0 && <div className="map-offer-confirmation"><strong>No active area</strong><p>Start with this offer. Fates can only be used in the instance where you collect them.</p><button className="outline-button" onClick={onUseOffer}>Start area with this offer</button></div>}
        {mapReady && (mode === 'invoke' || offerReady) && <>
        {mode === 'offer' && !alreadyCollected && offer.cards.length > 0 && solverControl.settings.profile.objective !== 'viscera' && <label className="checkbox-row last-offer-control">
          <input type="checkbox" checked={lastOffer} onChange={event => onChange({ ...workspace, lastOfferId: event.target.checked ? offer.id : null })} />
          Last offer in this area
        </label>}
        {!portfolioMode && <><div className="advisor-outcome" data-state={outcomeState} aria-live="polite" aria-atomic="true">
          {mode === 'offer' && alreadyCollected ? <><h3>{chosen ? `Choice added: ${cardName(chosen)}` : 'Invocation recorded'}</h3><p>Capture the next offer, or plan the Fates you have collected.</p>{!!collection.cards.length && <button className="outline-button" onClick={() => onChange({ ...workspace, mode: 'invoke' })}>Plan this collection</button>}</>
            : !goal ? <><h3>Select the reward you want.</h3><p>Choose a goal to compare specific Fates. Unknown icons stay unknown.</p><button className="outline-button" onClick={() => { if (priorities.current) { priorities.current.show(); priorities.current.element?.querySelector('select')?.focus() } }}>Set reward goal</button></>
            : mode === 'offer' && recommendations?.comparison === 'no-improvement' ? <><h3>No improvement for this goal.</h3><p>{recommendations.baseline?.activated ? 'Your collection already reaches this combo threshold.' : 'None of these Fates improves the best known plan from your collection.'} Choose another reward goal, or pick based on the modifiers in game.</p></>
            : mode === 'invoke' && !!invocation?.collectingPlans?.length ? <><h3>{invocation.collectingPlans[0].threshold === null ? 'Combo activation unresolved' : 'Combo incomplete — collect more Fates'}</h3><p>No active reward for {goal.label} is established. Progress is useful for choosing another Fate, but does not pay this reward now.</p></>
            : result?.status === 'insufficient' ? <><h3>No supported recommendation yet.</h3><p>{mode === 'offer' ? `No offered Fate has a confirmed improvement for ${goal.label}. Check the cards and identify their rewards.` : `No active reward for ${goal.label} can be established. Add collected Fates and identify their rewards.`}</p></>
            : mode === 'offer' && recommendations ? <>
              <h3>{recommendations.status === 'provisional' ? 'Provisional preference: ' : recommendations.recommendedCardIds.length > 1 ? 'Equal matches: ' : 'Recommended: '}{recommendations.recommendedCardIds.map(id => cardName(offer.cards.find(card => card.id === id))).join(' / ')}</h3>
              {recommendations.status === 'provisional' && <p><AppIcon name="warning" />Missing data or unresolved mechanics may change this ranking.</p>}
              {recommendations.recommendedCardIds.length > 1 && <p>No single winner.</p>}
            </> : <h3>{invocation?.status === 'provisional' ? 'Provisional invocation plan' : 'Suggested invocation plan'}</h3>}
        </div>
        {goal && recommendations && !alreadyCollected && <p className="advisor-baseline"><RewardSymbol label={goal.label} /><span>Collection best</span><strong>{recommendations.baseline?.targetCount ?? 0}{goal.kind === 'combo' ? `/${recommendations.baseline?.threshold ?? recommendations.candidates.find(item => item.plan)?.plan?.threshold ?? '?'}` : ''}</strong><span>{goal.label} icons</span></p>}</>}
        </>}
        {!portfolioMode && reviewFirst && reviewSection}
        {portfolioMode ? <PortfolioAdvice review={reviewFirst ? reviewSection : undefined} limit={limit} lastOffer={lastOffer} onPriorities={() => priorities.current?.show()} offer={offer} collected={collection.cards} mode={mode} profile={solverControl.settings.profile} excludedCardIds={workspace.excludedCardIds} onExclude={toggleExcluded} mapReady={mapReady} offerReady={offerReady} alreadyCollected={alreadyCollected} chosen={chosen} saved={saved} automatic={automatic} onCollect={collect} onInvoke={completeInvocation} onPlan={() => onChange({ ...workspace, mode: 'invoke' })} /> : mode === 'offer' || !mapReady ? <OfferPreview offer={offer} saved={saved} automatic={automatic} embedded provisional={recommendations?.status === 'provisional'} highlightedCardIds={!alreadyCollected ? recommendations?.recommendedCardIds : undefined} renderAdvice={offerReady ? card => {
          const candidate = recommendations?.candidates.find(item => item.cardId === card.id)
          return <div className="advisor-candidates">
            <label className="checkbox-row"><input type="checkbox" checked={workspace.excludedCardIds.includes(card.id)} onChange={() => toggleExcluded(card.id)} />Exclude {cardName(card)} from plans</label>
            {excluded.has(card.id) && <p className="exclusion-reason">Excluded: {excluded.get(card.id)!.join(' · ')}</p>}
            <BuildWarnings cards={[card]} filters={filters} />
            {!alreadyCollected && <ThirdSlotPreview plan={candidate?.plan} />}
            {candidate && !alreadyCollected && <GainMark gain={candidate.gain} label={`${goal?.label} icons`} provisional={recommendations?.status === 'provisional' || recommendations?.comparison === 'unknown'} />}
            <button className={featuredId === card.id ? 'primary-choice collect-fate' : 'collect-fate'} aria-label={`Add ${cardName(card)} to collected`} onClick={() => collect(card)} disabled={alreadyCollected || excluded.has(card.id) || collection.cards.length >= MAX_COLLECTED_FATES}><AppIcon name="plus" />Collect Fate</button>
            {candidate?.plan && goal && <DetailPanel className="candidate-plan" title="Reward progress & invocation order" triggerLabel="Preview plan"><PlanDetails limit={limit} plan={candidate.plan} cards={allCards} collected={collection.cards} goal={goal} /></DetailPanel>}
          </div>
        } : undefined} /> : invocation && goal && <div className="advisor-plans">{invocation.plans.map((plan, index) => {
          const content = <article data-best={index === 0 || undefined} data-state={invocation.status}><h3 className={index === 0 ? 'sr-only' : undefined}>{index === 0 ? 'Best supported plan' : `Alternative ${index + 1}`}</h3><BuildWarnings cards={collection.cards.filter(card => plan.cardIds.includes(card.id))} filters={filters} merges={plan.merges} planWarnings={plan.warnings} /><PlanDetails limit={limit} plan={plan} cards={collection.cards} collected={collection.cards} goal={goal} /><button className={index === 0 ? 'primary-choice' : undefined} aria-label="Mark this invocation completed" onClick={() => completeInvocation(plan)}><AppIcon name="check" />Done in game</button><p className="hint">Removes these cards. Undo is available.</p></article>
          return index === 0 ? <div key={plan.cardIds.join(':')}>{content}</div> : <DetailPanel className="alternative-plan" key={plan.cardIds.join(':')} title={<>Alternative {index + 1} · {plan.targetCount}{plan.threshold ? `/${plan.threshold}` : ''} icons · {plan.cardIds.length} inputs</>}>{content}</DetailPanel>
        })}</div>}

        {offerReady && mode === 'offer' && <p className="hint choice-reminder">{workspace.usedOfferIds.includes(offer.id) ? 'This offer has already been invoked.' : alreadyCollected ? 'Choice recorded. Remove it from the collection to change.' : 'Check modifiers. Collect only your in-game choice.'}</p>}
        {mapReady && mode === 'invoke' && <>
          {!portfolioMode && !!invocation?.collectingPlans?.length && <div className="combo-progress"><h3>Progress while collecting</h3><p>{goal?.label}: {invocation.collectingPlans[0].targetCount}/{invocation.collectingPlans[0].threshold ?? '?'} icons · not active</p></div>}
          <RecordInvocation limit={limit} cards={collection.cards} onRecord={completeInvocation} />
        </>}
        {!mapReady && challenges}
        {/* Keep one stable slot: the journal must not remount while the area hydrates after a reload. */}
        {fightJournal}
        {!reviewFirst && reviewSection}
        {!portfolioMode && !!result?.excluded?.length && <DetailPanel title="Excluded by your settings"><ul>{result.excluded.map(row => <li key={row.cardId}>{cardName(allCards.find(card => card.id === row.cardId))}: {row.reasons.join(' · ')}</li>)}</ul></DetailPanel>}
        {!portfolioMode && result && result.warnings.length > 0 && <DetailPanel className="advisor-caveats" title="What limits this recommendation" triggerLabel={<><AppIcon name="question" />Why this result?</>}><ul className="advisor-warnings">{result.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul></DetailPanel>}
        <DetailPanel className="advice-notes" title={<>Advice notes & mechanics</>}><section className="advisor-caveats"><h3>How advice works</h3><p>Choose one reward, or compare a weighted portfolio of rewards with your build filters. Points reflect your priorities, not measured prices or expected profit. Item quantities, automatic danger estimates and future offers remain unknown. Check the modifiers before choosing.</p><p>Campaign areas have two invocation slots. Maps have three. A pair of matching Tier 1 Fates becomes Tier 2 and triples the first card’s regular rewards. Since 3.30.0b Hotfix 3, three copies of the same Fate triple the first and third rewards and discard the second. Advice supports regular rewards when all three tiers match and are checked. Two matching Tier 2 Fates triple the first card’s identified Currency combo icon. Put the Currency card first. With three matching Tier 2 Fates, the first and third cards contribute. When both outer cards carry Additional Valuable Currency Items, each adds a full set to the preview and earns the configured weight. The boss payout is unverified. Other combo families and mixed tiers remain unresolved.</p><p>Hotfix 2 removed Culling Strike from Tier 3 Crowkeeper, reduced Crowkeeper explosion and Wildfire wall damage, and fixed missing Viscera from some Fate-spawned bosses. Historical captures retain their original text. Exact danger and drop rates are unknown.</p><p>Patch notes checked on 18 November 2026. Black Frost invocation preview observed on 18 November 2026.</p><p><a href="https://www.pathofexile.com/forum/view-thread/4015683" target="_blank" rel="noreferrer">GGG 3.30.0b Hotfix 3</a> · <a href="https://www.pathofexile.com/forum/view-thread/4015564" target="_blank" rel="noreferrer">GGG 3.30.0b Hotfix 2</a> · <a href="https://www.youtube.com/watch?v=8CEAhCzmXJM&t=11220s" target="_blank" rel="noreferrer">GGG Fate mechanics Q&A</a></p></section>
        <section className="advisor-caveats"><h3>Viscera and boss rewards</h3><p>Grim-Fate empowered Pinnacle bosses always drop their Viscera. For regular Fate-empowered bosses, more invoked Fates and duplicates improve the chance. The odds and exact duplicate interactions are unknown.</p><p>Since 3.30.0c, a companion spawned by Savage, Pestilent or Sadist always drops its own Viscera when killed. The companion boss is random. The Viscera farming objective accounts for this drop separately from reward icon points.</p><p><a href={VISCERA_COMPANION_PATCH_URL} target="_blank" rel="noreferrer">GGG 3.30.0c</a> · <a href="https://www.pathofexile.com/forum/view-thread/4013527/page/1" target="_blank" rel="noreferrer">GGG Covens FAQ · 10 November 2026</a></p></section></DetailPanel>
      </section>
      <div className="map-sidebar">{source}<aside className="panel advisor-collection" aria-labelledby="collection-heading">
        <div className="section-heading"><h2 id="collection-heading">Collected in this area</h2><span className="muted">{collection.cards.length}/{MAX_COLLECTED_FATES}</span></div>
        {!!corrections.length && <div className="snapshot-corrections" role="status"><strong>Saved source offers have different card details.</strong><p>Your collected snapshots remain unchanged until you apply a correction.</p>{corrections.map(({ card, corrected }) => <button key={card.id} disabled={!mapReady} onClick={() => onChange({ ...workspace, collection: { ...collection, cards: collection.cards.map(item => item.id === card.id ? structuredClone(corrected) : item) } })}>Apply source correction: {cardName(card)}</button>)}</div>}
        {collection.cards.length ? <ul className="collected-fates">{collection.cards.map((card, index) => <li key={card.id}>
          <FateArtwork name={cardName(card)} />
          <div className="collected-identity"><strong>#{index + 1} {cardName(card)}</strong>
            <TierMark tier={card.tier} suggested={!!card.visualReview && !card.visualReview.tierReviewed} />
            <RewardStrip rewards={card.rewards} compact suggested={!!card.visualReview && !card.visualReview.rewardsReviewed} />
            <label className="checkbox-row exclusion-control"><input type="checkbox" disabled={!mapReady} checked={workspace.excludedCardIds.includes(card.id)} onChange={() => toggleExcluded(card.id)} />Exclude collected {cardName(card)} #{index + 1} from plans</label>
          </div>
          <button disabled={!mapReady} className="text-button remove-collected" aria-label={`Remove collected ${cardName(card)} ${index + 1}`} onClick={() => onChange({ ...workspace, collection: { ...collection, cards: collection.cards.filter(item => item.id !== card.id) } })}><AppIcon name="close" /></button>
        </li>)}</ul> : <p className="advisor-empty">No collected Fates yet.</p>}
        {mapReady && <DetailPanel deferContent ref={collectionEditor} className="collection-editor" title={<>Edit collected cards</>}>{collectedEditor}</DetailPanel>}
        {mapReady && !!collection.cards.length && mode === 'offer' && !alreadyCollected && <button className="outline-button" onClick={() => onChange({ ...workspace, mode: 'invoke' })}>Plan this collection</button>}
      </aside></div>
    </div>
}
