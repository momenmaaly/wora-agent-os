import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpenCheck, CircleAlert, Download, FileText, FlaskConical, LoaderCircle, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import { OsApiError, osApi, type ResearchDossier, type ResearchDossierSummary, type ResearchExperiment } from '../os/api.js';

const STATUS: Record<ResearchDossierSummary['status'], string> = { completed: 'مكتمل', partial: 'جزئي', failed: 'فاشل' };
const STANCE: Record<string, string> = { supports: 'يدعم', contradicts: 'يعارض', neutral: 'محايد', unclear: 'غير واضح' };

export function ResearchDossiersPanel() {
  const [dossiers, setDossiers] = useState<ResearchDossierSummary[]>([]);
  const [selected, setSelected] = useState<ResearchDossier | null>(null);
  const [experiments, setExperiments] = useState<ResearchExperiment[]>([]);
  const [experiment, setExperiment] = useState<ResearchExperiment | null>(null);
  const [experimentBusy, setExperimentBusy] = useState(false);
  const [objective, setObjective] = useState('Compare HTTP Retry-After guidance with the 503 Service Unavailable documentation');
  const [urlsText, setUrlsText] = useState('https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Retry-After\nhttps://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/503');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [result, experimentResult] = await Promise.all([osApi.researchDossiers(), osApi.researchExperiments()]);
      setDossiers(result.dossiers);
      setExperiments(experimentResult.experiments);
      setSelected((current) => current ?? null);
    } catch (err) {
      setError(err instanceof OsApiError ? err.message : 'تعذر تحميل ملفات البحث.');
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function open(id: string): Promise<void> {
    try {
      const dossier = await osApi.researchDossier(id);
      setSelected(dossier);
      setExperiment(experiments.find((item) => item.dossierId === id) ?? null);
    } catch (err) { setError(err instanceof OsApiError ? err.message : 'تعذر تحميل الملف البحثي.'); }
  }

  async function runExperiment(): Promise<void> {
    if (!selected || experimentBusy) return;
    setExperimentBusy(true); setError(null); setNotice(null);
    try {
      const result = await osApi.runDossierExperiment(selected.id);
      setExperiment(result);
      setExperiments((current) => [result, ...current.filter((item) => item.id !== result.id)]);
      setNotice(`تجربة ${result.id}: النتيجة ${result.result}.`);
    } catch (err) {
      setError(err instanceof OsApiError ? err.message : 'تعذر تشغيل التجربة.');
    } finally { setExperimentBusy(false); }
  }

  async function create(): Promise<void> {
    const urls = urlsText.split(/\s+/u).map((value) => value.trim()).filter(Boolean);
    if (!objective.trim() || !urls.length || busy) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const dossier = await osApi.createResearchDossier({ objective: objective.trim(), urls });
      setSelected(dossier);
      setNotice(`أُنشئ الملف ${dossier.id} بمهمة ${dossier.missionId}. الحالة: ${STATUS[dossier.status]}.`);
      await refresh();
    } catch (err) {
      setError(err instanceof OsApiError ? err.message : 'تعذر تشغيل البحث متعدد المصادر.');
    } finally { setBusy(false); }
  }

  function download(): void {
    if (!selected) return;
    const blob = new Blob([selected.reportMarkdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${selected.id}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const contradictionCount = useMemo(() => selected?.contradictions.length ?? 0, [selected]);

  return (
    <section className="os-research-programs">
      <div className="os-schedule-head">
        <div>
          <h2><BookOpenCheck size={18} aria-hidden="true" /> ملفات البحث متعددة المصادر</h2>
          <p className="subtle">بحث حقيقي بمصادر صريحة: تخطيط أسئلة، قراءة كل مصدر عبر الأداة الفعلية، تقييم موثوقية، اقتباسات قابلة للتتبع، اكتشاف تعارضات، وتقرير دائم.</p>
        </div>
        <button type="button" className="button ghost small" onClick={() => void refresh()} disabled={busy}><RefreshCw size={14} aria-hidden="true" /> تحديث</button>
      </div>

      {error && <div role="alert" className="os-alert"><CircleAlert size={15} aria-hidden="true" /> {error}</div>}
      {notice && <p className="subtle" role="status">{notice}</p>}

      <div className="os-decision-grid">
        <div className="os-table-wrap panel panel-pad">
          <h3>إنشاء ملف بحث</h3>
          <label className="label">الهدف<textarea className="field" rows={4} value={objective} onChange={(event) => setObjective(event.target.value)} maxLength={4000} /></label>
          <label className="label">مصادر صريحة — URL واحد في كل سطر (حتى 5، لا يتم اختراع مصدر)<textarea className="field" rows={5} dir="ltr" value={urlsText} onChange={(event) => setUrlsText(event.target.value)} /></label>
          <button type="button" className="button primary" onClick={() => void create()} disabled={busy || !objective.trim() || !urlsText.trim()}>
            {busy ? <LoaderCircle size={15} className="os-spin" /> : <Play size={15} />} تشغيل البحث
          </button>
          <p className="subtle">قد يستغرق البحث دقيقة لأن كل مصدر يُقرأ فعليًا قبل بناء التقرير. لا أسرار ولا رموز وصول في الواجهة.</p>
        </div>

        <div className="os-table-wrap panel panel-pad">
          <h3>تاريخ الملفات ({dossiers.length})</h3>
          {dossiers.length === 0 && <div className="os-empty"><FileText size={22} /><p>لسه مفيش ملفات بحث. أول بحث حقيقي هيظهر هنا.</p></div>}
          <div className="os-tool-grid">
            {dossiers.map((dossier) => (
              <button key={dossier.id} type="button" className={`os-twin-item${selected?.id === dossier.id ? ' is-active' : ''}`} onClick={() => void open(dossier.id)}>
                <strong dir="auto">{dossier.objective}</strong>
                <small>{STATUS[dossier.status]} · {dossier.sourceCount} مصادر · {dossier.claimCount} ادعاءات · {dossier.contradictionCount} تعارضات</small>
              </button>
            ))}
          </div>
        </div>
      </div>

      {selected && (
        <div className="os-result panel panel-pad">
          <div className="os-result-head">
            <ShieldCheck size={18} className={selected.status === 'completed' ? 'os-ok' : 'os-warning'} aria-hidden="true" />
            <h3 dir="auto">{selected.objective}</h3>
            <span className="os-spec-chip">{STATUS[selected.status]} · v{selected.version}</span>
          </div>
          <p className="subtle">المهمة <code dir="ltr">{selected.missionId}</code> · {selected.sources.length} مصادر · {selected.claims.length} ادعاءات · {contradictionCount} تعارضات · {selected.unansweredQuestionIds.length} أسئلة بلا دليل</p>
          <button type="button" className="button small" onClick={download}><Download size={13} aria-hidden="true" /> تنزيل التقرير Markdown</button>

          <h4>المصادر والموثوقية</h4>
          <div className="os-tool-grid">
            {selected.sources.map((source) => (
              <article className="os-tool-card panel" key={source.id}>
                <div className="os-tool-head"><code>{source.citation}</code><span className={`os-risk os-risk-${source.credibility.tier === 'high' ? 'low' : source.credibility.tier === 'untrusted' ? 'high' : 'medium'}`}>{source.credibility.tier} · {source.credibility.score}/100</span></div>
                <h3 dir="auto">{source.title || source.host}</h3>
                <p className="subtle" dir="ltr">{source.url}</p>
                <small className="subtle">HTTP {source.status ?? '—'} · {source.retrievedAt ?? 'لم يُقرأ'} · {source.digest ? source.digest.slice(0, 16) : 'بلا digest'}</small>
                {source.error && <p className="os-warning">{source.error}</p>}
                <ul className="os-acceptance">{source.credibility.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
              </article>
            ))}
          </div>

          <h4>الادعاءات والاقتباسات</h4>
          {selected.claims.length === 0 && <p className="subtle">لا يوجد ادعاء مدعوم بمصدر ناجح؛ هذا ليس نجاحًا جزئيًا مخفيًا.</p>}
          <ul className="os-acceptance">
            {selected.claims.map((claim) => (
              <li key={claim.id}><strong>{claim.citation}</strong> {claim.statement} <span className="subtle">({STANCE[claim.stance] ?? claim.stance} · ثقة {Math.round(claim.confidence * 100)}%)</span></li>
            ))}
          </ul>

          <h4>التعارضات</h4>
          {selected.contradictions.length === 0 ? <p className="subtle">لا توجد تعارضات مرشحة من الفحوص الحتمية.</p> : (
            <ul className="os-issues">{selected.contradictions.map((item) => <li key={item.id}><CircleAlert size={12} aria-hidden="true" /> {item.citationIds.join(' vs ')} · {item.note}</li>)}</ul>
          )}

          <h4>التجربة البحثية</h4>
          {!experiment && <p className="subtle">لا توجد تجربة محفوظة لهذا الملف. التجربة الحالية هي تحليل حتمي على الأدلة المخزنة، وليست دراسة خارجية جديدة.</p>}
          {experiment && (
            <div className="os-result panel panel-pad">
              <div className="os-result-head">
                <FlaskConical size={16} className={experiment.result === 'supported' ? 'os-ok' : 'os-warning'} aria-hidden="true" />
                <h4>{experiment.id} · {experiment.result}</h4>
                <span className="os-spec-chip">{experiment.kind}</span>
              </div>
              <p dir="auto">{experiment.hypothesis}</p>
              <ul className="os-acceptance">
                {experiment.metrics.map((metric) => (
                  <li key={metric.name}><strong>{metric.name}</strong>: {metric.baseline.toFixed(2)} → {metric.treatment.toFixed(2)} (delta {metric.delta.toFixed(2)}) · {metric.passed ? 'اجتاز' : 'لم يجتز'}</li>
                ))}
              </ul>
              <p className="subtle" dir="ltr">digest: {String(experiment.reproducible['inputDigest'] ?? '—')}</p>
              <ul className="os-issues">{experiment.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}</ul>
            </div>
          )}
          <button type="button" className="button small" onClick={() => void runExperiment()} disabled={experimentBusy}>
            {experimentBusy ? <LoaderCircle size={13} className="os-spin" /> : <FlaskConical size={13} />} {experiment ? 'إعادة حساب التجربة' : 'تشغيل التجربة'}
          </button>

          <h4>التقرير النهائي</h4>
          <pre className="os-pre" dir="ltr">{selected.reportMarkdown}</pre>
        </div>
      )}
    </section>
  );
}
