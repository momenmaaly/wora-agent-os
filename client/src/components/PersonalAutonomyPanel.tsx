import { useCallback, useEffect, useMemo, useState } from 'react';
import { Ban, CircleAlert, Compass, Globe2, LoaderCircle, Pause, Play, RefreshCw, Search, ShieldCheck, Sparkles } from 'lucide-react';
import { OsApiError, osApi, type AutonomySnapshot, type DiscoveryRecord, type EngineeringCycle, type SearchProviderStatus, type SourceDiscovery } from '../os/api.js';
import { useI18n } from '../i18n/I18nContext.js';
import { Button, StateMessage } from './ui.js';

const DISCOVERY_STATUS_KEY: Record<DiscoveryRecord['status'], string> = {
  proposed: 'personal.discoveryProposed', mission_created: 'personal.discoveryMission', failed: 'personal.discoveryFailed', abandoned: 'personal.discoveryAbandoned',
};

export function PersonalAutonomyPanel({ onMission }: { onMission?: (id: string) => void }) {
  const { t, lang } = useI18n();
  const [snapshot, setSnapshot] = useState<AutonomySnapshot | null>(null);
  const [providers, setProviders] = useState<SearchProviderStatus[]>([]);
  const [cycles, setCycles] = useState<EngineeringCycle[]>([]);
  const [objective, setObjective] = useState('Find unresolved reliability problems in autonomous research agents');
  const [search, setSearch] = useState<SourceDiscovery | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [state, providerList, engineering] = await Promise.all([osApi.autonomyState(), osApi.searchProviders(), osApi.engineeringCycles(10)]);
      setSnapshot(state);
      setProviders(providerList.providers);
      setCycles(engineering.cycles);
    } catch (err) {
      setError(err instanceof OsApiError ? err.message : t('personal.loadError'));
    }
  }, [t]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function act(name: string, work: () => Promise<void>): Promise<void> {
    if (busy) return;
    setBusy(name); setError(null); setNotice(null);
    try { await work(); await refresh(); }
    catch (err) { setError(err instanceof OsApiError ? err.message : t('personal.actionError')); }
    finally { setBusy(null); }
  }

  async function discover(): Promise<void> {
    if (objective.trim().length < 3) return;
    await act('search', async () => {
      const result = await osApi.discoverSources(objective.trim(), 5);
      setSearch(result);
      setNotice(result.selected.length
        ? t('personal.discovered').replace('{n}', String(result.selected.length))
        : t('personal.noSources'));
    });
  }

  async function createDossier(): Promise<void> {
    if (objective.trim().length < 3) return;
    await act('dossier', async () => {
      const dossier = await osApi.createResearchDossier({ objective: objective.trim(), autoDiscover: true });
      setNotice(t('personal.dossierCreated').replace('{id}', dossier.id).replace('{status}', dossier.status));
      onMission?.(dossier.missionId);
    });
  }

  const configuredProviders = useMemo(() => providers.filter((provider) => provider.configured), [providers]);
  const state = snapshot?.state;

  return (
    <section className="personal-autonomy panel" aria-labelledby="personal-autonomy-title">
      <div className="personal-autonomy-head">
        <div>
          <h2 id="personal-autonomy-title"><Compass size={18} aria-hidden="true" /> {t('personal.title')}</h2>
          <p className="subtle">{t('personal.subtitle')}</p>
        </div>
        <div className="personal-autonomy-actions">
          <span className={`os-risk ${state?.enabled ? 'os-risk-low' : 'os-risk-medium'}`}>
            {state?.enabled ? t('personal.autonomyOn') : t('personal.autonomyOff')}
          </span>
          <Button variant="ghost" size="small" icon={RefreshCw} onClick={() => void refresh()} disabled={Boolean(busy)}>{t('personal.refresh')}</Button>
        </div>
      </div>

      {error && <div role="alert" className="os-alert"><CircleAlert size={15} aria-hidden="true" /> {error}</div>}
      {notice && <p className="subtle" role="status">{notice}</p>}

      {!snapshot && !error && <StateMessage variant="loading" title={t('personal.loading')} />}

      {snapshot && (
        <>
          <div className="personal-autonomy-stats">
            <span><strong>{snapshot.activeMissions}</strong> {t('personal.activeMissions')}</span>
            <span><strong>{snapshot.limits.dailyCreated}/{snapshot.limits.maxDaily}</strong> {t('personal.dailyBudget')}</span>
            <span><strong>{state?.cycles ?? 0}</strong> {t('personal.cycles')}</span>
            <span><strong>{state?.failures ?? 0}</strong> {t('personal.failures')}</span>
            {state?.nextTickAt && <span className="subtle">{t('personal.nextTick')} {new Date(state.nextTickAt).toLocaleString(lang)}</span>}
          </div>

          <div className="personal-autonomy-controls">
            {state?.enabled
              ? <Button variant="destructive" size="small" icon={Pause} disabled={Boolean(busy)} onClick={() => void act('pause', async () => { await osApi.pauseAutonomy(); setNotice(t('personal.paused')); })}>{t('personal.pause')}</Button>
              : <Button variant="primary" size="small" icon={Play} disabled={Boolean(busy)} onClick={() => void act('enable', async () => { await osApi.enableAutonomy(); setNotice(t('personal.enabled')); })}>{t('personal.enable')}</Button>}
            <Button variant="ghost" size="small" icon={Sparkles} disabled={Boolean(busy)} onClick={() => void act('discover', async () => {
              const cycle = await osApi.runDiscoveryCycle();
              setNotice(t('personal.cycleDone').replace('{n}', String(cycle.discoveries.length)));
            })}>{busy === 'discover' ? <LoaderCircle size={14} className="os-spin" /> : null} {t('personal.runCycle')}</Button>
            <Button variant="ghost" size="small" icon={Globe2} disabled={Boolean(busy) || !state?.enabled} onClick={() => void act('tick', async () => {
              const result = await osApi.runAutonomyTick(true);
              setNotice(result.acted ? t('personal.tickDone').replace('{id}', result.missionId ?? '') : result.reason);
              if (result.missionId) onMission?.(result.missionId);
            })}>{busy === 'tick' ? <LoaderCircle size={14} className="os-spin" /> : null} {t('personal.tick')}</Button>
          </div>

          <div className="personal-autonomy-search">
            <label className="label" htmlFor="personal-objective">{t('personal.objective')}</label>
            <div className="personal-autonomy-input">
              <input id="personal-objective" className="field" dir="auto" maxLength={4000} value={objective} onChange={(event) => setObjective(event.target.value)} placeholder={t('personal.objectivePlaceholder')} />
              <Button variant="ghost" size="small" icon={Search} disabled={Boolean(busy) || objective.trim().length < 3} onClick={() => void discover()}>{busy === 'search' ? <LoaderCircle size={14} className="os-spin" /> : null} {t('personal.discover')}</Button>
              <Button variant="primary" size="small" icon={ShieldCheck} disabled={Boolean(busy) || objective.trim().length < 3} onClick={() => void createDossier()}>{busy === 'dossier' ? <LoaderCircle size={14} className="os-spin" /> : null} {t('personal.citedDossier')}</Button>
            </div>
            <p className="subtle">{t('personal.autoDossierNote')}</p>
          </div>

          <div className="personal-autonomy-providers">
            <strong>{t('personal.providers')}</strong>
            {providers.map((provider) => <span key={provider.id} className={`os-chip${provider.configured ? '' : ' os-chip-muted'}`} title={provider.limitations.join(' ')}>{provider.label}: {provider.configured ? t('personal.available') : t('personal.unavailable')}</span>)}
          </div>

          {search && (
            <div className="personal-autonomy-sources">
              <h3>{t('personal.selectedSources')} ({search.selected.length})</h3>
              {search.selected.length === 0 ? <p className="subtle">{t('personal.noSources')}</p> : (
                <ul className="os-acceptance">
                  {search.selected.map((source) => (
                    <li key={source.id}><a href={source.url} target="_blank" rel="noreferrer noopener" dir="ltr">{source.title}</a> <span className="subtle">· {source.providerId} · {t('personal.relevance')} {Math.round(source.score * 100)}%</span></li>
                  ))}
                </ul>
              )}
              {search.limitations.length > 0 && <details><summary>{t('personal.limitations')}</summary><ul className="os-acceptance">{search.limitations.map((line) => <li key={line}>{line}</li>)}</ul></details>}
            </div>
          )}

          <div className="personal-autonomy-discoveries">
            <h3>{t('personal.discoveries')} ({snapshot.discoveries.length})</h3>
            {snapshot.discoveries.length === 0 ? <p className="subtle">{t('personal.noDiscoveries')}</p> : (
              <div className="os-tool-grid">
                {snapshot.discoveries.slice(0, 6).map((discovery) => (
                  <article className="os-tool-card panel" key={discovery.id}>
                    <div className="os-tool-head"><span className="os-spec-chip">{t(DISCOVERY_STATUS_KEY[discovery.status])}</span><small className="subtle">{Math.round(discovery.score * 100)}%</small></div>
                    <h4 dir="auto">{discovery.objective}</h4>
                    <p className="subtle">{discovery.sources[0]?.providerId} · {discovery.sources[0]?.title}</p>
                    {discovery.missionId && <button type="button" className="button ghost small" onClick={() => onMission?.(discovery.missionId!)}>{t('personal.openMission')}</button>}
                    {discovery.status !== 'mission_created' && discovery.status !== 'abandoned' && (
                      <button type="button" className="button ghost small" disabled={Boolean(busy)} onClick={() => void act(`abandon-${discovery.id}`, async () => { await osApi.abandonDiscovery(discovery.id); setNotice(t('personal.abandoned')); })}><Ban size={13} aria-hidden="true" /> {t('personal.abandon')}</button>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>

          <div className="personal-autonomy-discoveries">
            <h3>{t('personal.improvements')} ({cycles.length})</h3>
            {cycles.length === 0 ? <p className="subtle">{t('personal.noImprovements')}</p> : (
              <div className="os-tool-grid">
                {cycles.map((cycle) => (
                  <article className="os-tool-card panel" key={cycle.id}>
                    <div className="os-tool-head"><span className={`os-risk ${cycle.status === 'failed' ? 'os-risk-high' : 'os-risk-low'}`}>{t(`personal.improvement${cycle.status === 'pr-opened' ? 'Pr' : cycle.status === 'failed' ? 'Failed' : 'Verified'}`)}</span><small className="subtle">{new Date(cycle.createdAt).toLocaleDateString(lang)}</small></div>
                    <h4 dir="auto">{cycle.objective}</h4>
                    <p className="subtle">{cycle.hypothesis}</p>
                    {cycle.branch && <code className="subtle" dir="ltr">{cycle.branch}</code>}
                    {cycle.changedFiles.length > 0 && <p className="subtle">{cycle.changedFiles.join(', ')}</p>}
                    {cycle.prUrl && <a className="button ghost small" href={cycle.prUrl} target="_blank" rel="noreferrer noopener">{t('personal.openPr')}</a>}
                  </article>
                ))}
              </div>
            )}
          </div>

          <details className="personal-autonomy-limits">
            <summary>{t('personal.limitations')}</summary>
            <ul className="os-acceptance">{snapshot.limitations.map((line) => <li key={line}>{line}</li>)}</ul>
          </details>
        </>
      )}
    </section>
  );
}
