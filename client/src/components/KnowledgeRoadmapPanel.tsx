import { useCallback, useEffect, useState } from 'react';
import { BrainCircuit, CircleAlert, Globe2, LoaderCircle, RefreshCw } from 'lucide-react';
import { OsApiError, osApi, type GlobalRoadmap, type KnowledgeRecord } from '../os/api.js';

export function KnowledgeRoadmapPanel() {
  const [knowledge, setKnowledge] = useState<KnowledgeRecord[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [roadmap, setRoadmap] = useState<GlobalRoadmap | null>(null);
  const [busy, setBusy] = useState<'roadmap' | 'global' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [knowledgeResult, roadmapResult] = await Promise.all([osApi.knowledge(), osApi.globalRoadmap()]);
      setKnowledge(knowledgeResult.knowledge);
      setCounts(knowledgeResult.snapshot.counts);
      setRoadmap(roadmapResult);
    } catch (err) {
      setError(err instanceof OsApiError ? err.message : 'تعذر تحميل المعرفة وخريطة Global.');
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function refreshRoadmap(): Promise<void> {
    setBusy('roadmap'); setError(null); setNotice(null);
    try { setRoadmap(await osApi.refreshGlobalRoadmap()); setNotice('تم تحديث خريطة Global من الأدلة المخزنة.'); }
    catch (err) { setError(err instanceof OsApiError ? err.message : 'تعذر تحديث الخريطة.'); }
    finally { setBusy(null); }
  }

  async function runGlobalResearch(): Promise<void> {
    setBusy('global'); setError(null); setNotice(null);
    try {
      const result = await osApi.runGlobalResearch();
      setRoadmap(result.roadmap);
      setNotice(`اكتشاف Global: ${result.cycle.discoveries.length} فرصة، ${result.cycle.failures.length} فشل.`);
      await refresh();
    } catch (err) { setError(err instanceof OsApiError ? err.message : 'تعذر تشغيل بحث Global.'); }
    finally { setBusy(null); }
  }

  return (
    <section className="os-research-programs">
      <div className="os-schedule-head">
        <div>
          <h2><BrainCircuit size={18} aria-hidden="true" /> المعرفة طويلة المدى وخريطة WORA Global</h2>
          <p className="subtle">ملاحظات، مستندات، فرضيات، نتائج تجارب، وقرارات هندسية منفصلة، كلها مرشحة وليست حقائق مؤكدة. خريطة Global تُبنى من الأدلة ولا تدّعي أن Global مبني.</p>
        </div>
        <button type="button" className="button ghost small" onClick={() => void refresh()} disabled={Boolean(busy)}><RefreshCw size={14} /> تحديث</button>
      </div>

      {error && <div role="alert" className="os-alert"><CircleAlert size={15} /> {error}</div>}
      {notice && <p className="subtle" role="status">{notice}</p>}

      <div className="os-decision-grid">
        <div className="os-table-wrap panel panel-pad">
          <h3>سجل المعرفة ({knowledge.length})</h3>
          <p className="subtle">حالات: {Object.entries(counts).map(([kind, count]) => `${kind}=${count}`).join(' · ') || 'لا يوجد بعد'}</p>
          {knowledge.length === 0 && <p className="subtle">لا توجد معرفة محفوظة بعد. البحث والتجارب والهندسة ستضيف سجلات مرشحة.</p>}
          <ul className="os-acceptance">
            {knowledge.slice(0, 12).map((item) => (
              <li key={item.id}><strong>{item.kind}</strong> · {item.title} <span className="subtle">({item.status} · ثقة {Math.round(item.confidence * 100)}%)</span></li>
            ))}
          </ul>
        </div>

        <div className="os-table-wrap panel panel-pad">
          <h3><Globe2 size={16} /> خريطة Global ({roadmap?.items.length ?? 0})</h3>
          <p className="subtle">{roadmap ? Object.entries(roadmap.counts).map(([status, count]) => `${status}=${count}`).join(' · ') : 'لم تُحدّث بعد'}</p>
          <div className="os-examples">
            <button type="button" className="button small" onClick={() => void refreshRoadmap()} disabled={Boolean(busy)}>{busy === 'roadmap' ? <LoaderCircle size={13} className="os-spin" /> : <RefreshCw size={13} />} تحديث الخريطة</button>
            <button type="button" className="button primary small" onClick={() => void runGlobalResearch()} disabled={Boolean(busy)}>{busy === 'global' ? <LoaderCircle size={13} className="os-spin" /> : <Globe2 size={13} />} بحث Global</button>
          </div>
          <ul className="os-acceptance">
            {(roadmap?.items ?? []).slice(0, 12).map((item) => (
              <li key={item.id}><strong>{item.area}</strong> · {item.title} <span className="subtle">({item.status} · {Math.round(item.priority * 100)}%)</span><br /><span className="subtle">{item.need}</span></li>
            ))}
          </ul>
          {roadmap?.limitations.map((limitation) => <p className="subtle" key={limitation}>• {limitation}</p>)}
        </div>
      </div>
    </section>
  );
}
