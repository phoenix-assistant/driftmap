/**
 * Core analyzer — orchestrates parsing, graph building, and metric computation.
 */

import * as fs from 'fs';
import * as path from 'path';
import { extractCallGraph, extractDependencyGraph } from './parsers';
import { Graph, createGraph, mergeGraphs, compareGraphs, GraphDiff } from './graph';
import { computeCoupling, computeDrift, CouplingReport, DriftScore } from './metrics';
import { getCommits, getFileAtCommit, getFilesAtCommit, getChangeFrequency } from './git';

const SUPPORTED_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py'];

export interface AnalyzeResult {
  modulesAnalyzed: number;
  callGraph: Graph;
  dependencyGraph: Graph;
  coupling: CouplingReport;
}

export interface CompareResult {
  before: AnalyzeResult;
  after: AnalyzeResult;
  graphDiff: GraphDiff;
  drift: DriftScore[];
}

export interface DriftReport {
  period: { from: string; to: string };
  modulesAnalyzed: number;
  driftScore: number;
  hotspots: Array<{
    module: string;
    coupling_before: number;
    coupling_after: number;
    coupling_increase: string;
    complexity_delta: string;
    risk: string;
    recommendation: string;
  }>;
  graphDiff: {
    nodes_added: number;
    nodes_removed: number;
    edges_added: number;
    edges_removed: number;
  };
}

/**
 * Analyze a directory at its current state.
 */
export function analyze(dir: string): AnalyzeResult {
  const files = findSourceFiles(dir);
  let callGraph = createGraph();
  let depGraph = createGraph();

  for (const file of files) {
    const source = fs.readFileSync(file, 'utf-8');
    const relPath = path.relative(dir, file);
    callGraph = mergeGraphs(callGraph, extractCallGraph(relPath, source));
    depGraph = mergeGraphs(depGraph, extractDependencyGraph(relPath, source));
  }

  const combined = mergeGraphs(callGraph, depGraph);
  const coupling = computeCoupling(combined);

  return {
    modulesAnalyzed: files.length,
    callGraph,
    dependencyGraph: depGraph,
    coupling,
  };
}

/**
 * Compare two git commits.
 */
export async function compare(dir: string, commitA: string, commitB: string): Promise<CompareResult> {
  const before = await analyzeAtCommit(dir, commitA);
  const after = await analyzeAtCommit(dir, commitB);

  const combinedBefore = mergeGraphs(before.callGraph, before.dependencyGraph);
  const combinedAfter = mergeGraphs(after.callGraph, after.dependencyGraph);

  const graphDiff = compareGraphs(combinedBefore, combinedAfter);
  const freq = await getChangeFrequency(dir);
  const drift = computeDrift(before.coupling, after.coupling, freq);

  return { before, after, graphDiff, drift };
}

/**
 * Generate a drift report for a time period.
 */
export async function report(dir: string, since: string): Promise<DriftReport> {
  const commits = await getCommits(dir, since);

  if (commits.length < 2) {
    const current = analyze(dir);
    return {
      period: { from: since, to: new Date().toISOString().split('T')[0] },
      modulesAnalyzed: current.modulesAnalyzed,
      driftScore: 0,
      hotspots: [],
      graphDiff: { nodes_added: 0, nodes_removed: 0, edges_added: 0, edges_removed: 0 },
    };
  }

  const oldestHash = commits[commits.length - 1].hash;
  const newestHash = commits[0].hash;

  const result = await compare(dir, oldestHash, newestHash);

  const topHotspots = result.drift
    .filter(d => d.risk !== 'low')
    .slice(0, 10);

  const overallScore = Math.round(
    result.drift.reduce((s, d) => s + d.score, 0) / Math.max(result.drift.length, 1)
  );

  return {
    period: {
      from: commits[commits.length - 1].date?.split('T')[0] || since,
      to: commits[0].date?.split('T')[0] || new Date().toISOString().split('T')[0],
    },
    modulesAnalyzed: result.after.modulesAnalyzed,
    driftScore: overallScore,
    hotspots: topHotspots.map(d => ({
      module: d.module,
      coupling_before: d.couplingBefore,
      coupling_after: d.couplingAfter,
      coupling_increase: d.couplingIncrease,
      complexity_delta: d.complexityDelta,
      risk: d.risk,
      recommendation: d.recommendation,
    })),
    graphDiff: {
      nodes_added: result.graphDiff.nodesAdded,
      nodes_removed: result.graphDiff.nodesRemoved,
      edges_added: result.graphDiff.edgesAdded,
      edges_removed: result.graphDiff.edgesRemoved,
    },
  };
}

async function analyzeAtCommit(dir: string, commitHash: string): Promise<AnalyzeResult> {
  const files = await getFilesAtCommit(dir, commitHash);
  let callGraph = createGraph();
  let depGraph = createGraph();

  for (const file of files) {
    const source = await getFileAtCommit(dir, file, commitHash);
    if (!source) continue;
    callGraph = mergeGraphs(callGraph, extractCallGraph(file, source));
    depGraph = mergeGraphs(depGraph, extractDependencyGraph(file, source));
  }

  const combined = mergeGraphs(callGraph, depGraph);
  const coupling = computeCoupling(combined);

  return {
    modulesAnalyzed: files.length,
    callGraph,
    dependencyGraph: depGraph,
    coupling,
  };
}

function findSourceFiles(dir: string): string[] {
  const results: string[] = [];
  const ignored = ['node_modules', '.git', 'dist', 'build', 'coverage', '__pycache__'];

  function walk(d: string) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch { return; }

    for (const entry of entries) {
      if (ignored.includes(entry.name)) continue;
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (SUPPORTED_EXTS.includes(path.extname(entry.name))) {
        results.push(full);
      }
    }
  }

  walk(dir);
  return results;
}
