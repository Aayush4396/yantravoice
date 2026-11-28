import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Search,
  ShieldAlert,
  Play,
  CheckCircle2,
  XCircle,
  FileText,
  Wrench,
} from 'lucide-react';
import type {
  EvalSuiteReport,
  PlantDocument,
  SearchResponse,
  SourceDocType,
} from '../shared/types.ts';

const SAMPLE_SEARCH_PROMPTS = [
  'Hydraulic Press 3 mein E-47 pressure gir raha hai',
  'CNC Spindle 2 ALM-304 thermal overload coolant strainer',
  'Conveyor Line B VFD-12 overcurrent bearing',
  'Air Compressor 1 ERR-88 oil separator filter',
  'Boiler 5 fault X-999 steam valve (Out-of-Corpus test)',
];

const SOURCE_LABELS: Record<SourceDocType, string> = {
  oem_manual: 'OEM Manual',
  past_ticket: 'Past Ticket',
  shift_log: 'Shift Log',
};

export const KnowledgeBaseView: React.FC = () => {
  const [subTab, setSubTab] = useState<'corpus' | 'eval'>('corpus');
  const [documents, setDocuments] = useState<PlantDocument[]>([]);
  const [sourceFilter, setSourceFilter] = useState<'all' | SourceDocType>('all');
  const [selectedDocId, setSelectedDocId] = useState<string>('');
  const [queryText, setQueryText] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<SearchResponse | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  // 30-query Evaluation Harness state
  const [runningEval, setRunningEval] = useState(false);
  const [evalReport, setEvalReport] = useState<EvalSuiteReport | null>(null);
  const [evalError, setEvalError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/corpus')
      .then((res) => res.json())
      .then((data: { documents?: PlantDocument[] }) => {
        if (!active || !Array.isArray(data.documents)) return;
        setDocuments(data.documents);
        if (data.documents.length > 0) {
          setSelectedDocId(data.documents[0].docId);
        }
      })
      .catch(() => {
        // handled silently on unmount
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredDocs =
    sourceFilter === 'all'
      ? documents
      : documents.filter((d) => d.sourceType === sourceFilter);

  const selectedDoc =
    documents.find((d) => d.docId === selectedDocId) ?? filteredDocs[0] ?? null;

  const executeSearch = async (textOverride?: string) => {
    const q = (textOverride ?? queryText).trim();
    if (!q) return;
    if (textOverride !== undefined) setQueryText(q);
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, limit: 4 }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as SearchResponse;
      setSearchResult(data);
      if (data.hits.length > 0) {
        setSelectedDocId(data.hits[0].docId);
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  };

  const handleRunEval = async () => {
    setRunningEval(true);
    setEvalError(null);
    try {
      const res = await fetch('/api/eval/run', { method: 'POST' });
      if (!res.ok) {
        throw new Error(`Evaluation endpoint returned HTTP ${res.status}`);
      }
      const report = (await res.json()) as EvalSuiteReport;
      setEvalReport(report);
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningEval(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
            Grounded Plant Knowledge Base
          </h1>
          <p className="text-sm text-[#475569] dark:text-[#94A3B8] mt-1">
            Hybrid retrieval (exact fault code + 768-dim <span className="font-mono">gemini-embedding-2</span>) over 4 plant assets with strict <span className="font-mono">NO_SOURCE_FOUND</span> refusal.
          </p>
        </div>

        <div className="flex items-center gap-1 bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-lg p-1">
          <button
            type="button"
            onClick={() => setSubTab('corpus')}
            className={`px-4 h-10 rounded-md text-sm font-medium transition-colors cursor-pointer ${
              subTab === 'corpus'
                ? 'bg-[#1D4ED8] text-white'
                : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
            }`}
          >
            Corpus &amp; Live Search
          </button>
          <button
            type="button"
            onClick={() => setSubTab('eval')}
            className={`px-4 h-10 rounded-md text-sm font-medium transition-colors cursor-pointer ${
              subTab === 'eval'
                ? 'bg-[#1D4ED8] text-white'
                : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
            }`}
          >
            30-Query Eval Harness
          </button>
        </div>
      </div>

      {subTab === 'corpus' ? (
        <>
          {/* Live Cross-Language Search Bar */}
          <section className="bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl p-5 space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void executeSearch();
              }}
              className="flex flex-col sm:flex-row gap-3"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#64748B] absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={queryText}
                  onChange={(e) => setQueryText(e.target.value)}
                  placeholder="Test cross-language query (Hindi, Tamil, Marathi, English, or fault code e.g. E-47)…"
                  className="w-full h-12 pl-11 pr-4 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B1120] text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
              <button
                type="submit"
                disabled={searching || !queryText.trim()}
                className="h-12 px-6 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-sm font-medium transition-colors cursor-pointer shrink-0"
              >
                {searching ? 'Searching…' : 'Run Hybrid Search'}
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
              <span className="font-mono uppercase text-[11px]">Test queries:</span>
              {SAMPLE_SEARCH_PROMPTS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => void executeSearch(sample)}
                  className="underline decoration-[#CBD5E1] dark:decoration-[#334155] underline-offset-4 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] transition-colors cursor-pointer text-left"
                >
                  {sample}
                </button>
              ))}
            </div>

            {searchError && (
              <div className="text-xs text-[#DC2626] font-mono">Search error: {searchError}</div>
            )}

            {searchResult && (
              <div className="border-t border-[#E2E8F0] dark:border-[#1E293B] pt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[#475569] dark:text-[#94A3B8]">
                  <span>
                    Measured Tool: <strong className="text-[#0F172A] dark:text-white">{searchResult.toolLatencyMs} ms</strong>
                    {' · '}
                    Embed: {searchResult.embeddingLatencyMs} ms
                    {' · '}
                    Cache: {searchResult.cacheHit ? 'HIT' : 'MISS'}
                    {' · '}
                    Engine: {searchResult.mode}
                  </span>
                  <span
                    className={
                      searchResult.noSourceFound ? 'text-[#D97706] font-semibold' : 'text-[#059669] font-semibold'
                    }
                  >
                    {searchResult.noSourceFound
                      ? 'NO_SOURCE_FOUND (Refusal Enforced)'
                      : `${searchResult.hits.length} Grounded Citation(s)`}
                  </span>
                </div>

                {searchResult.noSourceFound ? (
                  <div className="rounded-lg border border-[#D97706]/40 bg-[#D97706]/5 p-4 text-sm text-[#92400E] dark:text-[#FBBF24]">
                    {searchResult.reason}
                  </div>
                ) : (
                  <div className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B] border border-[#E2E8F0] dark:border-[#1E293B] rounded-lg">
                    {searchResult.hits.map((hit) => (
                      <button
                        key={hit.docId}
                        type="button"
                        onClick={() => setSelectedDocId(hit.docId)}
                        className="w-full text-left px-4 py-3 hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/40 transition-colors cursor-pointer"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                            {hit.title}
                          </span>
                          <span className="text-xs font-mono text-[#1D4ED8] dark:text-[#60A5FA]">
                            {hit.docId} · {hit.pageRef} · score {hit.score} ({hit.matchType})
                          </span>
                        </div>
                        <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-1">
                          {hit.excerpt}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Split Corpus Browser & Document Reader */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-[#1E293B] flex flex-wrap items-center gap-1">
                {(['all', 'oem_manual', 'past_ticket', 'shift_log'] as const).map((src) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => setSourceFilter(src)}
                    className={`px-3 h-8 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      sourceFilter === src
                        ? 'bg-[#1D4ED8] text-white'
                        : 'text-[#64748B] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
                    }`}
                  >
                    {src === 'all' ? `All (${documents.length})` : SOURCE_LABELS[src]}
                  </button>
                ))}
              </div>

              <div className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B] max-h-[540px] overflow-y-auto">
                {filteredDocs.map((doc) => {
                  const active = selectedDoc?.docId === doc.docId;
                  return (
                    <button
                      key={doc.docId}
                      type="button"
                      onClick={() => setSelectedDocId(doc.docId)}
                      className={`w-full text-left px-5 py-4 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#1D4ED8]/[0.06] dark:bg-[#1D4ED8]/15'
                          : 'hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/30'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">
                        <span>
                          {doc.docId} · {doc.pageRef}
                        </span>
                        <span>{SOURCE_LABELS[doc.sourceType]}</span>
                      </div>
                      <h3 className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] mt-1">
                        {doc.title}
                      </h3>
                      <p className="text-xs font-mono text-[#475569] dark:text-[#94A3B8] mt-1">
                        {doc.machineName} · {doc.faultCodes[0]} · {doc.partSkus.join(', ')}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-7 bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl p-6 space-y-5">
              {selectedDoc ? (
                <>
                  <div className="border-b border-[#E2E8F0] dark:border-[#1E293B] pb-4 space-y-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#1D4ED8] dark:text-[#60A5FA]">
                      <FileText className="w-4 h-4" />
                      <span>
                        {selectedDoc.docId} · {selectedDoc.pageRef} · {selectedDoc.updatedLabel}
                      </span>
                    </div>
                    <h2 className="text-xl font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      {selectedDoc.title}
                    </h2>
                    <p className="text-xs font-mono text-[#64748B] dark:text-[#94A3B8]">
                      Asset: {selectedDoc.machineName} · Fault Codes: {selectedDoc.faultCodes.join(', ')} · Linked SKUs: {selectedDoc.partSkus.join(', ')}
                    </p>
                  </div>

                  {selectedDoc.lotoSteps.length > 0 && (
                    <div className="rounded-lg border border-[#D97706]/40 bg-[#D97706]/[0.05] p-4 space-y-2">
                      <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider font-semibold text-[#B45309] dark:text-[#FBBF24]">
                        <ShieldAlert className="w-4 h-4" />
                        Verified Retrieved-Only LOTO Safety Steps
                      </div>
                      <ol className="list-decimal list-inside space-y-1.5 text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                        {selectedDoc.lotoSteps.map((step, i) => (
                          <li key={i} className="leading-relaxed">
                            {step}
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                      <Wrench className="w-3.5 h-3.5" />
                      Document Summary
                    </div>
                    <p className="text-sm text-[#0F172A] dark:text-[#E2E8F0] leading-relaxed">
                      {selectedDoc.summary}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                      <BookOpen className="w-3.5 h-3.5" />
                      Full Grounded Excerpt
                    </div>
                    <p className="text-sm text-[#334155] dark:text-[#CBD5E1] leading-relaxed whitespace-pre-line">
                      {selectedDoc.content}
                    </p>
                  </div>
                </>
              ) : (
                <div className="py-16 text-center text-sm text-[#64748B]">
                  Select a plant document to inspect its grounded content and LOTO steps.
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        /* 30-Query Cross-Language Evaluation Harness View */
        <section className="space-y-6">
          <div className="bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Phase 1 Cross-Language Evaluation Suite (30 Queries)
              </h2>
              <p className="text-sm text-[#475569] dark:text-[#94A3B8]">
                Measures retrieval hit rate across Hindi/Hinglish, Tamil/Tanglish, Marathi, and Indian English, plus 3 out-of-corpus <span className="font-mono">NO_SOURCE_FOUND</span> checks, 2 out-of-stock checks, and 2 LOTO safety checks.
              </p>
            </div>
            <button
              type="button"
              disabled={runningEval}
              onClick={() => void handleRunEval()}
              className="h-12 px-5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer shrink-0"
            >
              <Play className="w-4 h-4" />
              {runningEval ? 'Running 30 Queries…' : 'Run 30-Query Eval Suite'}
            </button>
          </div>

          {evalError && (
            <div className="rounded-lg border border-[#DC2626]/40 bg-[#DC2626]/5 p-4 text-sm text-[#DC2626]">
              {evalError}
            </div>
          )}

          {evalReport && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-5 bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0] dark:divide-[#1E293B]">
                <div className="p-5">
                  <span className="text-xs uppercase tracking-wider text-[#64748B]">Overall Hit Rate</span>
                  <p className="text-2xl font-semibold font-mono tabular-nums mt-1 text-[#059669]">
                    {evalReport.hitRatePct}%
                  </p>
                  <span className="text-xs font-mono text-[#64748B]">
                    {evalReport.passedQueries}/{evalReport.totalQueries} passed
                  </span>
                </div>
                <div className="p-5">
                  <span className="text-xs uppercase tracking-wider text-[#64748B]">NO_SOURCE_FOUND</span>
                  <p className="text-2xl font-semibold font-mono tabular-nums mt-1 text-[#059669]">
                    {evalReport.noSourceAccuracyPct}%
                  </p>
                  <span className="text-xs font-mono text-[#64748B]">3 out-of-corpus checks</span>
                </div>
                <div className="p-5">
                  <span className="text-xs uppercase tracking-wider text-[#64748B]">LOTO Safety</span>
                  <p className="text-2xl font-semibold font-mono tabular-nums mt-1 text-[#059669]">
                    {evalReport.lotoAccuracyPct}%
                  </p>
                  <span className="text-xs font-mono text-[#64748B]">Retrieved-only verified</span>
                </div>
                <div className="p-5">
                  <span className="text-xs uppercase tracking-wider text-[#64748B]">p50 Tool Latency</span>
                  <p className="text-2xl font-semibold font-mono tabular-nums mt-1 text-[#0F172A] dark:text-[#F8FAFC]">
                    {evalReport.p50ToolMs} ms
                  </p>
                  <span className="text-xs font-mono text-[#64748B]">Avg {evalReport.avgToolMs} ms</span>
                </div>
                <div className="p-5">
                  <span className="text-xs uppercase tracking-wider text-[#64748B]">p95 Tool Latency</span>
                  <p className="text-2xl font-semibold font-mono tabular-nums mt-1 text-[#0F172A] dark:text-[#F8FAFC]">
                    {evalReport.p95ToolMs} ms
                  </p>
                  <span className="text-xs font-mono text-[#64748B]">{evalReport.mode}</span>
                </div>
              </div>

              <div className="bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] dark:border-[#1E293B] text-[11px] font-mono uppercase tracking-wider text-[#64748B] bg-[#F8FAFC]/70 dark:bg-[#0B1120]/50">
                        <th className="py-3 px-5">ID</th>
                        <th className="py-3 px-3">Lang</th>
                        <th className="py-3 px-4">Query</th>
                        <th className="py-3 px-4">Top Match</th>
                        <th className="py-3 px-4 text-right">Tool ms</th>
                        <th className="py-3 px-5 text-right">Result</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B] text-xs">
                      {evalReport.results.map((row) => (
                        <tr key={row.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/30">
                          <td className="py-3 px-5 font-mono font-medium">{row.id}</td>
                          <td className="py-3 px-3 font-mono text-[#64748B]">{row.language}</td>
                          <td className="py-3 px-4 text-[#0F172A] dark:text-[#E2E8F0] max-w-md">
                            <div>{row.query}</div>
                            <div className="text-[11px] text-[#64748B] mt-0.5">{row.notes}</div>
                          </td>
                          <td className="py-3 px-4 font-mono text-[#475569] dark:text-[#CBD5E1] whitespace-nowrap">
                            {row.noSourceFound ? 'NO_SOURCE_FOUND' : row.actualTopDocId ?? '--'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {row.toolLatencyMs} ms
                          </td>
                          <td className="py-3 px-5 text-right whitespace-nowrap">
                            {row.passed ? (
                              <span className="inline-flex items-center gap-1 font-mono text-[#059669]">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                PASS
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-mono text-[#DC2626]">
                                <XCircle className="w-3.5 h-3.5" />
                                FAIL
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
};
