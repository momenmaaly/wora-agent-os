// Fresh child process per acquisition attempt / arm-seed (preregistration
// measurement rule). Reads one JSON job on stdin, writes one JSON result
// on stdout. Held-out data never enters this process.
import {
  buildLibrary, nativeDiscovery, hybridDiscovery, suppliedExhaustive,
  retrievalOnly, memorizationNN, EVAL_CAP, WALL_CAP_MS,
} from './lib.mjs';

let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  const job = JSON.parse(input);
  const t0 = performance.now();
  const built = buildLibrary();
  const byRender = new Map(built.terms.map((t) => [t.render, t]));
  const resolve = (renders) => renders.map((r) => {
    const t = byRender.get(r);
    if (!t) throw new Error(`render not in library: ${r}`);
    return t;
  });
  let out;
  const strip = (r) => ({
    status: r.status, abstain: r.abstain, program: r.program ?? null,
    evaluations: r.evaluations, wallMs: r.wallMs,
    exactFitsInBeam: r.exactFitsInBeam ?? null,
    exactFitsFoundAtDepth: r.exactFitsFoundAtDepth ?? null,
    librarySize: r.librarySize ?? null,
    candidatesConsidered: r.candidatesConsidered ?? null,
    exactFitCount: r.exactFitCount ?? null,
    totalAbsError: r.totalAbsError ?? null,
  });
  if (job.kind === 'native') {
    const library = job.renders ? resolve(job.renders) : null;
    const r = nativeDiscovery(job.examples, library, {
      beamWidth: job.beamWidth ?? 64,
      evalCap: job.evalCap ?? EVAL_CAP,
      wallCapMs: job.wallCapMs ?? WALL_CAP_MS,
    });
    out = strip(r);
    if (job.examples.length === 0) out.evaluations = built.setupEvaluations;
  } else if (job.kind === 'hybrid') {
    const r = hybridDiscovery(job.examples, resolve(job.renders), {
      evalCap: job.evalCap ?? EVAL_CAP,
      wallCapMs: job.wallCapMs ?? WALL_CAP_MS,
    });
    out = {
      ...strip(r),
      fallbackTriggered: r.fallbackTriggered,
      stage1: strip(r.stage1),
      stage2: r.stage2 ? strip(r.stage2) : null,
    };
  } else if (job.kind === 'supplied') {
    out = strip(suppliedExhaustive(job.examples));
  } else if (job.kind === 'retrieval') {
    const r = retrievalOnly(job.examples);
    out = { ...strip(r), abstain: null };
  } else if (job.kind === 'memorization') {
    const r = memorizationNN(job.examples);
    out = { ...strip(r), evaluations: job.examples.length * job.scorePoints };
  } else {
    throw new Error(`unknown job kind ${job.kind}`);
  }
  out.childWallMs = performance.now() - t0;
  out.peakRssBytes = process.resourceUsage().maxrss * 1024;
  out.setupEvaluations = built.setupEvaluations;
  process.stdout.write(JSON.stringify(out));
});
