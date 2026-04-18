/**
 * Weisfeiler-Leman graph kernel for structural comparison.
 * Computes hash-based node labels iteratively, then compares
 * label histograms to quantify graph similarity.
 */

import { Graph } from './types';
import { createHash } from 'crypto';

function hashStr(s: string): string {
  return createHash('sha256').update(s).digest('hex').slice(0, 16);
}

/**
 * Run WL iterations to produce label histograms.
 */
function wlLabels(g: Graph, iterations: number = 3): Map<string, number> {
  const nodeIds = Array.from(g.nodes.keys());
  // Build adjacency
  const adj = new Map<string, string[]>();
  for (const id of nodeIds) adj.set(id, []);
  for (const e of g.edges) {
    adj.get(e.source)?.push(e.target);
    adj.get(e.target)?.push(e.source);
  }

  // Initial labels = node type
  let labels = new Map<string, string>();
  for (const [id, node] of g.nodes) {
    labels.set(id, node.type);
  }

  const allLabels: string[] = [];

  for (let i = 0; i < iterations; i++) {
    const newLabels = new Map<string, string>();
    for (const id of nodeIds) {
      const neighbors = adj.get(id) || [];
      const neighborLabels = neighbors.map(n => labels.get(n) || '').sort();
      const combined = `${labels.get(id)}|${neighborLabels.join(',')}`;
      newLabels.set(id, hashStr(combined));
    }
    labels = newLabels;
    for (const l of labels.values()) allLabels.push(l);
  }

  // Build histogram
  const hist = new Map<string, number>();
  for (const l of allLabels) {
    hist.set(l, (hist.get(l) || 0) + 1);
  }
  return hist;
}

export interface GraphDiff {
  nodesAdded: number;
  nodesRemoved: number;
  edgesAdded: number;
  edgesRemoved: number;
  similarity: number; // 0-1, 1 = identical
}

/**
 * Compare two graphs structurally using WL kernel + set difference.
 */
export function compareGraphs(before: Graph, after: Graph): GraphDiff {
  const beforeIds = new Set(before.nodes.keys());
  const afterIds = new Set(after.nodes.keys());

  const nodesAdded = [...afterIds].filter(id => !beforeIds.has(id)).length;
  const nodesRemoved = [...beforeIds].filter(id => !afterIds.has(id)).length;

  const edgeKey = (e: { source: string; target: string }) => `${e.source}->${e.target}`;
  const beforeEdges = new Set(before.edges.map(edgeKey));
  const afterEdges = new Set(after.edges.map(edgeKey));

  const edgesAdded = [...afterEdges].filter(e => !beforeEdges.has(e)).length;
  const edgesRemoved = [...beforeEdges].filter(e => !afterEdges.has(e)).length;

  // WL kernel similarity
  const histA = wlLabels(before);
  const histB = wlLabels(after);

  const allKeys = new Set([...histA.keys(), ...histB.keys()]);
  let dot = 0, magA = 0, magB = 0;
  for (const k of allKeys) {
    const a = histA.get(k) || 0;
    const b = histB.get(k) || 0;
    dot += a * b;
    magA += a * a;
    magB += b * b;
  }

  const similarity = (magA === 0 && magB === 0) ? 1 : dot / (Math.sqrt(magA) * Math.sqrt(magB));

  return { nodesAdded, nodesRemoved, edgesAdded, edgesRemoved, similarity };
}
