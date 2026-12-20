// Fresh child process per arm-seed and for canonicalise/reload
// (preregistration measurement + retention protocol). Reads one JSON
// job on stdin, writes one JSON result on stdout. Held-out data never
// enters this process.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  buildLibrary, nativeDiscovery, hybridDiscovery, suppliedExhaustive,
  retrievalOnly, memorizationNN, evalNode, EVAL_CAP, WALL_CAP_MS,
} from './lib.mjs';
import { parseRender, nodeSize, canonicalisePrograms } from './canon.mjs';

let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  const job = JSON.parse(input);
  const t0 = performance.now();
  const built = buildLibrary();
  const byRender = new Map(built.terms.map((t) => [t.render, t]));
  const resolve = (renders) => renders.map((r) => {
    const t = byRender.get(r);
    if (t) return t;
    const node = parseRender(r);
    return { node, render: r, size: nodeSize(node) };
  });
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
  let out;
  if (job.kind === 'canonicalise') {
    const bytes = readFileSync(job.retainedPath);
    const retained = JSON.parse(bytes.toString('utf8'));
    const exactPrograms = retained.acquisition
      .filter((a) => a.status === 'exact').map((a) => a.program);
    const canon = canonicalisePrograms(exactPrograms);
    out = {
      retainedSha256: createHash('sha256').update(bytes).digest('hex'),
      exactProgramCount: exactPrograms.length,
      renderLibrary: retained.libraries.reuse,
      wrongRawLibrary: retained.libraries.wrongRaw,
      carried: {
        acquisitionEvaluations: retained.claims.C.acquisitionEvaluations,
        acquisitionWallMs: retained.claims.C.acquisitionWallMs,
        maintenanceEvaluations: retained.claims.C.maintenanceEvaluations,
        maintenanceWallMs: retained.claims.C.maintenanceWallMs,
        wrongLibraryConstructionEvaluations:
          retained.claims.C.wrongLibraryConstructionEvaluations,
        wrongLibraryConstructionWallMs:
          retained.claims.C.wrongLibraryConstructionWallMs,
      },
      canon,
      evaluations: canon.evaluations,
      wallMs: canon.wallMs,
    };
  } else if (job.kind === 'reload') {
    // Signature-verify serialized renders against expected renders.
    let evaluations = 0;
    let verified = true;
    let renders = null;
    try {
      renders = JSON.parse(job.serialized).renders;
      if (!Array.isArray(renders) || renders.length !== job.expectedRenders.length) {
        verified = false;
      } else {
        for (let idx = 0; idx < renders.length; idx += 1) {
          const node = parseRender(renders[idx]);
          const expectedNode = parseRender(job.expectedRenders[idx]);
          for (let x = -12; x <= 12 && verified; x += 1) {
            for (let z = -12; z <= 12; z += 1) {
              evaluations += 2;
              if (evalNode(node, x, z) !== evalNode(expectedNode, x, z)) {
                verified = false; break;
              }
            }
          }
          if (!verified) break;
        }
      }
    } catch {
      verified = false;
    }
    out = { verified, renders, evaluations, wallMs: performance.now() - t0 };
  } else if (job.kind === 'native') {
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
  out.peakRssBytes = process.resourceUsage().maxRSS * 1024;
  out.setupEvaluations = built.setupEvaluations;
  process.stdout.write(JSON.stringify(out));
});
