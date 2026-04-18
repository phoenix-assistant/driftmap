/**
 * Coupling and complexity metrics computed from graphs.
 */

import { Graph } from '../graph';

export interface ModuleMetrics {
  module: string;
  fanIn: number;   // how many modules depend on this
  fanOut: number;  // how many modules this depends on
  instability: number; // fanOut / (fanIn + fanOut), 0=stable, 1=unstable
  complexity: number;  // number of internal edges (calls within module)
}

export interface CouplingReport {
  modules: ModuleMetrics[];
  totalCoupling: number;
  avgInstability: number;
}

/**
 * Compute coupling metrics from a graph (dependency or call graph).
 */
export function computeCoupling(g: Graph): CouplingReport {
  // Group nodes by file/module directory
  const moduleMap = new Map<string, Set<string>>();
  for (const [id, node] of g.nodes) {
    const mod = getModulePath(node.file);
    if (!moduleMap.has(mod)) moduleMap.set(mod, new Set());
    moduleMap.get(mod)!.add(id);
  }

  const fanInCount = new Map<string, number>();
  const fanOutCount = new Map<string, number>();
  const internalEdges = new Map<string, number>();

  for (const mod of moduleMap.keys()) {
    fanInCount.set(mod, 0);
    fanOutCount.set(mod, 0);
    internalEdges.set(mod, 0);
  }

  for (const edge of g.edges) {
    const srcNode = g.nodes.get(edge.source);
    const tgtNode = g.nodes.get(edge.target);
    if (!srcNode || !tgtNode) continue;

    const srcMod = getModulePath(srcNode.file);
    const tgtMod = getModulePath(tgtNode.file);

    if (srcMod === tgtMod) {
      internalEdges.set(srcMod, (internalEdges.get(srcMod) || 0) + 1);
    } else {
      fanOutCount.set(srcMod, (fanOutCount.get(srcMod) || 0) + 1);
      fanInCount.set(tgtMod, (fanInCount.get(tgtMod) || 0) + 1);
    }
  }

  const modules: ModuleMetrics[] = [];
  for (const mod of moduleMap.keys()) {
    const fi = fanInCount.get(mod) || 0;
    const fo = fanOutCount.get(mod) || 0;
    modules.push({
      module: mod,
      fanIn: fi,
      fanOut: fo,
      instability: (fi + fo) === 0 ? 0 : fo / (fi + fo),
      complexity: internalEdges.get(mod) || 0,
    });
  }

  const totalCoupling = modules.reduce((s, m) => s + m.fanIn + m.fanOut, 0);
  const avgInstability = modules.length === 0 ? 0 :
    modules.reduce((s, m) => s + m.instability, 0) / modules.length;

  return { modules, totalCoupling, avgInstability };
}

function getModulePath(filePath: string): string {
  // Group by parent directory
  const parts = filePath.split('/');
  if (parts.length <= 2) return filePath;
  // Return up to second-to-last segment as module
  return parts.slice(0, -1).join('/') + '/';
}

export interface DriftScore {
  module: string;
  couplingBefore: number;
  couplingAfter: number;
  couplingIncrease: string;
  complexityDelta: string;
  risk: 'low' | 'medium' | 'high' | 'critical';
  recommendation: string;
  score: number;
}

/**
 * Compute drift scores by comparing coupling reports.
 */
export function computeDrift(before: CouplingReport, after: CouplingReport, changeFrequency: Map<string, number> = new Map()): DriftScore[] {
  const beforeMap = new Map(before.modules.map(m => [m.module, m]));
  const afterMap = new Map(after.modules.map(m => [m.module, m]));

  const allModules = new Set([...beforeMap.keys(), ...afterMap.keys()]);
  const scores: DriftScore[] = [];

  for (const mod of allModules) {
    const b = beforeMap.get(mod);
    const a = afterMap.get(mod);

    const cBefore = b ? b.fanIn + b.fanOut : 0;
    const cAfter = a ? a.fanIn + a.fanOut : 0;
    const compBefore = b ? b.complexity : 0;
    const compAfter = a ? a.complexity : 0;

    const couplingDelta = cBefore === 0 ? cAfter : (cAfter - cBefore) / cBefore;
    const complexityDelta = compBefore === 0 ? compAfter : (compAfter - compBefore) / compBefore;
    const freq = changeFrequency.get(mod) || 1;

    const score = Math.abs(couplingDelta) * (1 + Math.abs(complexityDelta)) * freq;

    let risk: DriftScore['risk'] = 'low';
    if (score > 10) risk = 'critical';
    else if (score > 5) risk = 'high';
    else if (score > 2) risk = 'medium';

    const increase = cBefore === 0 ? 'new' : `${(cAfter / cBefore).toFixed(1)}x`;
    const compDeltaStr = compBefore === 0 ? (compAfter > 0 ? 'new' : '0%') :
      `${complexityDelta >= 0 ? '+' : ''}${(complexityDelta * 100).toFixed(0)}%`;

    let recommendation = '';
    if (risk === 'critical') recommendation = 'Module is becoming a god object. Consider extracting shared logic.';
    else if (risk === 'high') recommendation = 'Coupling is growing fast. Review module boundaries.';
    else if (risk === 'medium') recommendation = 'Monitor — coupling trend is upward.';

    scores.push({
      module: mod,
      couplingBefore: cBefore,
      couplingAfter: cAfter,
      couplingIncrease: increase,
      complexityDelta: compDeltaStr,
      risk,
      recommendation,
      score,
    });
  }

  return scores.sort((a, b) => b.score - a.score);
}
