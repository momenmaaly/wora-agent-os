import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, Bot, Clock3, Cpu, PhoneCall, Play, Pause, RefreshCw, Search, Square, Sparkles } from 'lucide-react';
import {
  OsApiError, osApi, type BriefingRecord, type CapabilityCandidate, type ModelRegistrySnapshot,
  type OperationalReadinessReport, type OperationsSnapshot, type VoiceStatus,
} from '../os/api.js';
import { Button, StateMessage } from './ui.js';

function duration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

function bytes(value: number | null | undefined): string {
  if (value === null || value === undefined) return 'unavailable';
  const mb = value / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

export function OperationsPanel({ onMission }: { onMission?: (id: string) => void }) {
  const [operations, setOperations] = useState<OperationsSnapshot | null>(null);
  const [readiness, setReadiness] = useState<OperationalReadinessReport | null>(null);
  const [models, setModels] = useState<ModelRegistrySnapshot | null>(null);
  const [voice, setVoice] = useState<VoiceStatus | null>(null);
  const [briefing, setBriefing] = useState<BriefingRecord | null>(null);
  const [candidates, setCandidates] = useState<CapabilityCandidate[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [nextOperations, nextReadiness, nextModels, nextVoice, nextBriefings, nextCandidates] = await Promise.all([
        osApi.operations(), osApi.operationsReadiness(), osApi.modelRegistry(), osApi.voiceStatus(), osApi.briefings(5), osApi.capabilityCandidates(10),
      ]);
      setOperations(nextOperations);
      setReadiness(nextReadiness);
      setModels(nextModels);
      setVoice(nextVoice);
      setBriefing(nextBriefings.latest);
      setCandidates(nextCandidates.candidates);
    } catch (err) {
      setError(err instanceof OsApiError ? err.message : 'Could not load operations state.');
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function act(name: string, work: () => Promise<string | void>): Promise<void> {
    if (busy) return;
    setBusy(name); setError(null); setNotice(null);
    try {
      const message = await work();
      if (message) setNotice(message);
      await refresh();
    } catch (err) {
      setError(err instanceof OsApiError ? err.message : 'Operation failed.');
    } finally { setBusy(null); }
  }

  const control = operations?.control ?? 'paused';
  const verifiedModels = models?.models.filter((model) => model.status === 'verified') ?? [];
  const unreachable = models?.providers.filter((provider) => provider.configured && !provider.reachable) ?? [];
  const readinessRisk = (status: string): 'low' | 'medium' | 'high' =>
    status === 'verified' ? 'low' : status === 'disabled' ? 'medium' : 'high';

  return (
    <section className="panel" aria-labelledby="operations-title">
      <div className="personal-autonomy-head">
        <div>
          <h2 id="operations-title"><Activity size={18} aria-hidden="true" /> Operations control</h2>
          <p className="subtle">Durable scheduler, model availability, owner briefings, and capability discovery. No control here is decorative.</p>
        </div>
        <div className="personal-autonomy-actions">
          <span className={`os-risk ${control === 'running' ? 'os-risk-low' : control === 'stopped' ? 'os-risk-high' : 'os-risk-medium'}`}>{control}</span>
          <Button variant="ghost" size="small" icon={RefreshCw} onClick={() => void refresh()} disabled={Boolean(busy)}>Refresh</Button>
        </div>
      </div>

      {error && <div role="alert" className="os-alert"><AlertTriangle size={15} aria-hidden="true" /> {error}</div>}
      {notice && <p className="subtle" role="status">{notice}</p>}
      {!operations && !error && <StateMessage variant="loading" title="Loading operations state" />}

      {operations && (
        <>
          <div className="personal-autonomy-controls">
            {control !== 'running'
              ? <Button variant="primary" size="small" icon={Play} disabled={Boolean(busy)} onClick={() => void act('resume', async () => { await osApi.resumeOperations('owner resumed from control center'); return 'Autonomy resumed.'; })}>Resume</Button>
              : <Button variant="ghost" size="small" icon={Pause} disabled={Boolean(busy)} onClick={() => void act('pause', async () => { await osApi.pauseOperations('owner paused from control center'); return 'Autonomy paused between cycles.'; })}>Pause</Button>}
            <Button variant="destructive" size="small" icon={Square} disabled={Boolean(busy) || control === 'stopped'} onClick={() => void act('stop', async () => {
              const result = await osApi.stopOperations('owner stopped from control center');
              return `Stopped; cancelled ${result.cancelled.length} autonomous mission(s).`;
            })}>Stop</Button>
            <Button variant="ghost" size="small" icon={Sparkles} disabled={Boolean(busy)} onClick={() => void act('tick', async () => {
              const result = await osApi.runAutonomyTick(true);
              if (result.missionId) onMission?.(result.missionId);
              return result.acted ? `Created mission ${result.missionId ?? ''}.` : result.reason;
            })}>Run next objective</Button>
          </div>

          <div className="personal-autonomy-stats">
            <span><strong>{operations.queue.pendingObjectives}</strong> queued objectives</span>
            <span><strong>{operations.scheduler.activeMissionLeases}</strong> mission leases</span>
            <span><strong>{operations.scheduler.activeTaskLeases}</strong> task leases</span>
            <span><strong>{duration(operations.continuous.durationMs)}</strong> observed continuity</span>
            <span><strong>{operations.continuous.cycles}</strong> worker cycles</span>
            <span><strong>{operations.scheduler.ticks.liveness}</strong> scheduler</span>
            <span><strong>{operations.scheduler.ticks.restartCount}</strong> worker boots</span>
          </div>

          <div className="os-tool-grid">
            <article className="os-tool-card panel">
              <div className="os-tool-head"><strong><Clock3 size={15} aria-hidden="true" /> Continuous operation</strong><span className={`os-risk os-risk-${operations.continuous.status === 'running' ? 'low' : 'medium'}`}>{operations.continuous.status}</span></div>
              <p className="subtle">Longest observed heartbeat gap: {duration(operations.continuous.longestGapMs)}. The seven-day target is not claimed until duration reaches seven days.</p>
              <p className="subtle" dir="ltr">{operations.persistence.databasePath}</p>
            </article>
            <article className="os-tool-card panel">
              <div className="os-tool-head"><strong><Activity size={15} aria-hidden="true" /> Operational readiness</strong><span className={`os-risk os-risk-${readiness ? readinessRisk(readiness.overall === 'ready' ? 'verified' : readiness.overall === 'blocked' ? 'unavailable' : 'configured-but-unverified') : 'medium'}`}>{readiness?.overall ?? 'loading'}</span></div>
              {readiness ? (
                <>
                  <p className="subtle">{readiness.counts.verified} verified · {readiness.counts['configured-but-unverified']} configured/unverified · {readiness.counts.unavailable} unavailable · {readiness.counts.disabled} disabled</p>
                  <ul className="os-acceptance">{readiness.items.filter((entry) => entry.required).map((entry) => <li key={entry.id}><strong>{entry.label}:</strong> {entry.status} — {entry.summary}</li>)}</ul>
                  {readiness.ownerActions.length > 0 && <p className="subtle">Next: {readiness.ownerActions[0]}</p>}
                </>
              ) : <p className="subtle">Readiness report has not loaded.</p>}
            </article>
            <article className="os-tool-card panel">
              <div className="os-tool-head"><strong><Cpu size={15} aria-hidden="true" /> Scheduler & resources</strong><span className={`os-risk os-risk-${operations.scheduler.ticks.liveness === 'executing' ? 'low' : operations.scheduler.ticks.liveness === 'stale' ? 'high' : 'medium'}`}>{operations.scheduler.ticks.liveness}</span></div>
              <p className="subtle">Latest tick: {operations.scheduler.ticks.latest ? `${operations.scheduler.ticks.latest.status} · ${operations.scheduler.ticks.latest.outcome.slice(0, 140)}` : 'none recorded'}</p>
              <p className="subtle">Age: {operations.scheduler.ticks.latestAgeMs === null ? 'unknown' : duration(operations.scheduler.ticks.latestAgeMs)} · longest gap: {duration(operations.scheduler.ticks.longestGapMs)} · restarts: {operations.scheduler.ticks.restartCount}</p>
              <p className="subtle">Worker RSS: {bytes(operations.scheduler.resources.worker?.rssBytes ?? operations.scheduler.resources.apiProcess.rssBytes)} · disk free: {bytes(operations.scheduler.resources.worker?.diskFreeBytes ?? operations.scheduler.resources.apiProcess.diskFreeBytes)} · DB: {bytes(operations.scheduler.resources.worker?.dbBytes ?? operations.scheduler.resources.apiProcess.dbBytes)}</p>
              <p className="subtle">Trend: CPU {operations.scheduler.resources.trend?.cpuPercent ?? 'unavailable'}% · disk growth {bytes(operations.scheduler.resources.trend?.diskGrowthBytes)} · DB growth {bytes(operations.scheduler.resources.trend?.dbGrowthBytes)}</p>
              {operations.scheduler.resources.pressure.blocked
                ? <p className="subtle">Resource pressure: {operations.scheduler.resources.pressure.reasons.join('; ')}</p>
                : <p className="subtle">No resource pressure at the latest sample. Source: {operations.scheduler.resources.source}.</p>}
              {operations.scheduler.resources.unavailable.length > 0 && <p className="subtle">Unavailable: {operations.scheduler.resources.unavailable.map((entry) => entry.field).join(', ')}</p>}
            </article>
            <article className="os-tool-card panel">
              <div className="os-tool-head"><strong><Bot size={15} aria-hidden="true" /> Durable queue</strong><span className="subtle">{operations.scheduler.executor}</span></div>
              <p className="subtle">Missions: {Object.entries(operations.queue.missions).map(([key, value]) => `${key} ${value}`).join(' · ') || 'none'}</p>
              <p className="subtle">Tasks: {Object.entries(operations.queue.tasks).map(([key, value]) => `${key} ${value}`).join(' · ') || 'none'}</p>
              <p className="subtle">Recovery: {operations.recovery.resumable ? 'resume needed' : 'no interrupted work'}</p>
            </article>
            <article className="os-tool-card panel">
              <div className="os-tool-head"><strong><Cpu size={15} aria-hidden="true" /> Model ecosystem</strong><span className="subtle">{verifiedModels.length} verified</span></div>
              <p className="subtle">{models?.deterministicFallback ? 'Deterministic fallback is active; it is not reported as model-backed reasoning.' : 'A verified provider is available for task selection.'}</p>
              <p className="subtle">{models?.planner.reason ?? (models?.planner.configured ? `Planner: ${models.planner.provider}/${models.planner.model}` : 'Planner not configured.')}</p>
              <Button variant="ghost" size="small" icon={Search} disabled={Boolean(busy)} onClick={() => void act('models', async () => { const result = await osApi.probeModels(); return `Probed ${result.providers.length} provider(s); ${result.models.filter((model) => model.status === 'verified').length} model(s) verified.`; })}>Probe providers</Button>
              {unreachable.length > 0 && <p className="subtle">Unreachable: {unreachable.map((provider) => provider.id).join(', ')}</p>}
            </article>
            <article className="os-tool-card panel">
              <div className="os-tool-head"><strong><PhoneCall size={15} aria-hidden="true" /> Daily voice briefing</strong><span className={`os-risk os-risk-${voice?.delivery === 'ready' ? 'low' : 'medium'}`}>{voice?.delivery ?? 'unknown'}</span></div>
              <p className="subtle">22:00 Africa/Cairo. Next: {voice?.next?.local ?? 'not loaded'}.</p>
              {voice?.configured ? <p className="subtle">Telephony configured; delivery still requires a verified end-to-end call record.</p> : <p className="subtle">Blocked: {voice?.missing.join(', ') || 'provider not configured'}.</p>}
              {briefing && <p className="subtle">Latest: {briefing.status} / {briefing.deliveryStatus} · {new Date(briefing.scheduledFor).toLocaleString()}</p>}
              <Button variant="ghost" size="small" icon={PhoneCall} disabled={Boolean(busy)} onClick={() => void act('briefing', async () => { const result = await osApi.runBriefing(false); setBriefing(result.briefing); return `Briefing generated from persisted records; delivery ${result.briefing.deliveryStatus}.`; })}>Generate briefing</Button>
            </article>
          </div>

          {briefing && (
            <details className="personal-autonomy-limits" open>
              <summary>Latest briefing · {briefing.status}</summary>
              <p className="subtle">{briefing.summary}</p>
              {(['accomplishments', 'research', 'engineering', 'models', 'failures', 'ownerActions'] as const).map((section) => (
                <div key={section}><strong>{section}</strong><ul className="os-acceptance">{briefing.sections[section].map((line) => <li key={line}>{line}</li>)}</ul></div>
              ))}
            </details>
          )}

          <div className="personal-autonomy-discoveries">
            <h3>Capability candidates ({candidates.length})</h3>
            <div className="personal-autonomy-controls">
              <Button variant="ghost" size="small" icon={Search} disabled={Boolean(busy)} onClick={() => void act('capabilities', async () => { const result = await osApi.discoverCapabilities(); return `Discovered ${result.candidates.length} candidate(s); no code was installed.`; })}>Discover capabilities</Button>
            </div>
            {candidates.length === 0 ? <p className="subtle">No candidates yet. Discovery records public leads; it never installs code automatically.</p> : (
              <div className="os-tool-grid">{candidates.slice(0, 6).map((candidate) => (
                <article className="os-tool-card panel" key={candidate.id}>
                  <div className="os-tool-head"><span className="os-spec-chip">{candidate.status}</span><small className="subtle">{Math.round(candidate.relevance * 100)}%</small></div>
                  <h4 dir="auto">{candidate.name}</h4>
                  <p className="subtle">{candidate.kind}</p>
                  <a className="subtle" href={candidate.sourceUrl} target="_blank" rel="noreferrer noopener" dir="ltr">Open source</a>
                  {candidate.status === 'discovered' && <Button variant="ghost" size="small" icon={Search} disabled={Boolean(busy)} onClick={() => void act(`eval-${candidate.id}`, async () => { const result = await osApi.evaluateCapability(candidate.id); return `Read-only evaluation: ${result.status}.`; })}>Evaluate</Button>}
                  {candidate.status === 'monitor' && <Button variant="ghost" size="small" disabled={Boolean(busy)} onClick={() => void act(`adopt-${candidate.id}`, async () => { await osApi.decideCapability(candidate.id, 'adopt', 'Owner approved isolated review after read-only evaluation.'); return 'Marked for isolated adoption review; no code was installed.'; })}>Adopt for review</Button>}
                </article>
              ))}</div>
            )}
          </div>

          <details className="personal-autonomy-limits">
            <summary>Blockers and limits</summary>
            <ul className="os-acceptance">{operations.blockers.map((blocker) => <li key={`${blocker.at}-${blocker.source}`}>{blocker.source}: {blocker.detail}</li>)}</ul>
            <ul className="os-acceptance">{operations.limitations.map((line) => <li key={line}>{line}</li>)}</ul>
          </details>
        </>
      )}
    </section>
  );
}
