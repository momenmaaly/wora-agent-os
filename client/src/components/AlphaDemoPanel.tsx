import { useState } from 'react';
import { CheckCircle2, CircleAlert, FlaskConical, LoaderCircle, Play, ShieldCheck } from 'lucide-react';
import { OsApiError, osApi, type AlphaDemoResult } from '../os/api.js';
import { useI18n } from '../i18n/I18nContext.js';

function fill(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`{${key}}`, String(value)), template);
}

export function AlphaDemoPanel({ onCompleted }: { onCompleted: (missionId: string) => Promise<void> | void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AlphaDemoResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(): Promise<void> {
    if (busy) return;
    setBusy(true); setError(null); setResult(null);
    try {
      const next = await osApi.runAlphaDemo();
      setResult(next);
      await onCompleted(next.missionId);
    } catch (err) {
      setError(err instanceof OsApiError ? err.message : t('execution.alphaDemoFailed'));
    } finally {
      setBusy(false);
    }
  }

  const passed = result?.verifications.filter((entry) => entry.result === 'passed').length ?? 0;

  return (
    <section className="os-alpha-demo panel panel-pad" aria-labelledby="alpha-demo-title">
      <div className="os-detail-head">
        <div>
          <h2 id="alpha-demo-title"><FlaskConical size={18} aria-hidden="true" /> {t('execution.alphaDemoTitle')}</h2>
          <p className="subtle">{t('execution.alphaDemoSubtitle')}</p>
        </div>
        <button type="button" className="button primary" onClick={() => void run()} disabled={busy}>
          {busy ? <LoaderCircle size={16} className="os-spin" aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
          {busy ? t('execution.alphaDemoRunning') : t('execution.alphaDemoRun')}
        </button>
      </div>
      {busy && <p className="subtle" role="status">{t('execution.alphaDemoProgress')}</p>}
      {error && <div role="alert" className="os-alert"><CircleAlert size={16} aria-hidden="true" />{error}</div>}
      {result && (
        <div className="os-subpanel" role="status">
          <p>
            <CheckCircle2 size={16} className="os-ok" aria-hidden="true" />
            {' '}{fill(t('execution.alphaDemoComplete'), { status: result.status, mission: result.missionId })}
          </p>
          <div className="os-detail-meta">
            <span className="os-risk os-risk-low">{fill(t('execution.alphaDemoTests'), { exit: result.tests.exitCode })}</span>
            <span className="os-risk os-risk-low">{fill(t('execution.alphaDemoVerifications'), { passed, total: result.verifications.length })}</span>
            <button type="button" className="button small ghost" onClick={() => void onCompleted(result.missionId)}>
              {t('execution.alphaDemoOpen')}
            </button>
          </div>
          <ul className="os-acceptance">
            {result.tasks.map((task) => (
              <li key={task.id}><ShieldCheck size={13} aria-hidden="true" /> {task.title} · {task.tool ?? '—'} · {task.status}</li>
            ))}
          </ul>
          <p className="subtle" dir="auto">{result.research.title} — {result.research.url}</p>
          <p className="subtle">{t('execution.alphaDemoArtifacts')}: {result.research.documentArtifactId}, {result.research.screenshotArtifactId}, {result.tests.artifactIds.join(', ') || '—'}</p>
        </div>
      )}
    </section>
  );
}
