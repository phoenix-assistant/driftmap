/**
 * @phoenixaihub/driftmap
 * Architectural Drift Detection Engine
 */

export { analyze, compare, report } from './analyzer';
export type { AnalyzeResult, CompareResult, DriftReport } from './analyzer';
export { extractCallGraph, extractDependencyGraph } from './parsers';
export { createGraph, addNode, addEdge, mergeGraphs, compareGraphs } from './graph';
export type { Graph, GraphNode, GraphEdge, GraphDiff } from './graph';
export { computeCoupling, computeDrift } from './metrics';
export type { ModuleMetrics, CouplingReport, DriftScore } from './metrics';
export { getCommits, getFileAtCommit, getFilesAtCommit, getChangeFrequency } from './git';
export type { CommitInfo } from './git';
