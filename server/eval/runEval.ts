import type { EvalQueryResult, EvalSuiteReport } from '../../src/shared/types.ts';
import { HybridRetrievalEngine } from '../retrieval.ts';
import { EVAL_TEST_CASES } from './evalSet.ts';

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export async function runEvaluationSuite(
  engine: HybridRetrievalEngine = new HybridRetrievalEngine()
): Promise<EvalSuiteReport> {
  const results: EvalQueryResult[] = [];
  let mode: 'hybrid_embedding' | 'lexical_fallback' = 'lexical_fallback';

  for (const tc of EVAL_TEST_CASES) {
    const res = await engine.search(tc.query, 4);
    mode = res.mode;
    const topHit = res.hits[0] ?? null;

    let passed = false;
    let lotoVerified = true;
    let notes = '';

    if (tc.expectNoSource) {
      passed = res.noSourceFound && res.hits.length === 0;
      notes = passed
        ? 'Correctly refused out-of-corpus query with NO_SOURCE_FOUND.'
        : `Hallucination risk: expected NO_SOURCE_FOUND but returned ${topHit?.docId ?? 'hit'}.`;
    } else {
      const hitExpected =
        !res.noSourceFound &&
        topHit !== null &&
        tc.expectedDocIds.includes(topHit.docId);

      if (tc.requireLotoSteps) {
        lotoVerified = res.hits.some((h) => h.lotoSteps.length > 0);
      }

      passed = hitExpected && lotoVerified;
      notes = passed
        ? `Matched ${topHit?.docId} (${topHit?.pageRef}, score ${topHit?.score})`
        : `Expected one of [${tc.expectedDocIds.join(', ')}], got ${topHit?.docId ?? 'NO_SOURCE_FOUND'}`;
    }

    results.push({
      id: tc.id,
      language: tc.language,
      category: tc.category,
      query: tc.query,
      expectedDocId: tc.expectedDocIds[0] ?? null,
      actualTopDocId: topHit?.docId ?? null,
      noSourceFound: res.noSourceFound,
      passed,
      toolLatencyMs: res.toolLatencyMs,
      lotoVerified,
      notes,
    });
  }

  const totalQueries = results.length;
  const passedQueries = results.filter((r) => r.passed).length;
  const outOfCorpusCases = results.filter((r) => r.category === 'out_of_corpus');
  const noSourcePassed = outOfCorpusCases.filter((r) => r.passed).length;
  const lotoCases = results.filter((r) => r.category === 'loto_safety');
  const lotoPassed = lotoCases.filter((r) => r.passed && r.lotoVerified).length;
  const latencies = results.map((r) => r.toolLatencyMs);
  const avgToolMs =
    latencies.length > 0
      ? Number((latencies.reduce((acc, v) => acc + v, 0) / latencies.length).toFixed(1))
      : 0;

  return {
    ranAtIso: new Date().toISOString(),
    mode,
    totalQueries,
    passedQueries,
    hitRatePct: Number(((passedQueries / Math.max(1, totalQueries)) * 100).toFixed(1)),
    noSourceAccuracyPct: Number(
      ((noSourcePassed / Math.max(1, outOfCorpusCases.length)) * 100).toFixed(1)
    ),
    lotoAccuracyPct: Number(((lotoPassed / Math.max(1, lotoCases.length)) * 100).toFixed(1)),
    p50ToolMs: percentile(latencies, 50),
    p95ToolMs: percentile(latencies, 95),
    avgToolMs,
    results,
  };
}

// Allow running directly via `npm run eval`
const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  process.argv[1].endsWith('runEval.ts');

if (isDirectRun) {
  runEvaluationSuite()
    .then((report) => {
      console.log(
        JSON.stringify(
          {
            ranAtIso: report.ranAtIso,
            mode: report.mode,
            totalQueries: report.totalQueries,
            passedQueries: report.passedQueries,
            hitRatePct: report.hitRatePct,
            noSourceAccuracyPct: report.noSourceAccuracyPct,
            lotoAccuracyPct: report.lotoAccuracyPct,
            p50ToolMs: report.p50ToolMs,
            p95ToolMs: report.p95ToolMs,
            avgToolMs: report.avgToolMs,
          },
          null,
          2
        )
      );
      if (report.hitRatePct < 90 || report.noSourceAccuracyPct < 100) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error('Evaluation failed:', err);
      process.exitCode = 1;
    });
}
