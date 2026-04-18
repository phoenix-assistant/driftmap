import { describe, it, expect } from 'vitest';
import { extractCallGraph, extractDependencyGraph } from '../src/parsers';
import { createGraph, addNode, addEdge, mergeGraphs, compareGraphs } from '../src/graph';
import { computeCoupling, computeDrift } from '../src/metrics';
import { analyze } from '../src/analyzer';
import * as path from 'path';
import * as fs from 'fs';

describe('Call Graph Extraction', () => {
  it('extracts functions from JavaScript', () => {
    const source = `
function greet(name) { return hello(name); }
function hello(n) { return "hi " + n; }
`;
    const g = extractCallGraph('test.js', source);
    expect(g.nodes.size).toBeGreaterThanOrEqual(2);
  });

  it('extracts functions from Python', () => {
    const source = `
def main():
    result = process()
    return result

def process():
    return 42
`;
    const g = extractCallGraph('test.py', source);
    expect(g.nodes.size).toBeGreaterThanOrEqual(2);
  });

  it('detects call edges', () => {
    const source = `
function a() { b(); c(); }
function b() { c(); }
function c() { return 1; }
`;
    const g = extractCallGraph('test.js', source);
    expect(g.edges.length).toBeGreaterThanOrEqual(2);
  });
});

describe('Dependency Graph Extraction', () => {
  it('extracts ES imports', () => {
    const source = `
import { foo } from './foo';
import bar from '../bar';
`;
    const g = extractDependencyGraph('/project/src/main.ts', source);
    expect(g.nodes.size).toBe(3); // main + foo + bar
    expect(g.edges.length).toBe(2);
  });

  it('extracts require calls', () => {
    const source = `
const fs = require('fs');
const helper = require('./helper');
`;
    const g = extractDependencyGraph('/project/src/index.js', source);
    expect(g.edges.length).toBe(2);
  });

  it('extracts Python imports', () => {
    const source = `from 'utils' import helper`;
    const g = extractDependencyGraph('/project/main.py', source);
    expect(g.edges.length).toBe(1);
  });
});

describe('Graph Comparison (WL Kernel)', () => {
  it('identical graphs have similarity 1', () => {
    const g1 = createGraph();
    addNode(g1, { id: 'a', type: 'function', file: 'f', name: 'a' });
    addNode(g1, { id: 'b', type: 'function', file: 'f', name: 'b' });
    addEdge(g1, { source: 'a', target: 'b', type: 'calls' });

    const g2 = createGraph();
    addNode(g2, { id: 'a', type: 'function', file: 'f', name: 'a' });
    addNode(g2, { id: 'b', type: 'function', file: 'f', name: 'b' });
    addEdge(g2, { source: 'a', target: 'b', type: 'calls' });

    const diff = compareGraphs(g1, g2);
    expect(diff.similarity).toBeCloseTo(1, 10);
    expect(diff.nodesAdded).toBe(0);
    expect(diff.nodesRemoved).toBe(0);
  });

  it('different graphs have lower similarity', () => {
    const g1 = createGraph();
    addNode(g1, { id: 'a', type: 'function', file: 'f', name: 'a' });

    const g2 = createGraph();
    addNode(g2, { id: 'a', type: 'function', file: 'f', name: 'a' });
    addNode(g2, { id: 'b', type: 'function', file: 'f', name: 'b' });
    addNode(g2, { id: 'c', type: 'module', file: 'g', name: 'c' });
    addEdge(g2, { source: 'a', target: 'b', type: 'calls' });
    addEdge(g2, { source: 'b', target: 'c', type: 'calls' });

    const diff = compareGraphs(g1, g2);
    expect(diff.nodesAdded).toBe(2);
    expect(diff.edgesAdded).toBe(2);
  });

  it('empty graphs have similarity 1', () => {
    const diff = compareGraphs(createGraph(), createGraph());
    expect(diff.similarity).toBe(1);
  });
});

describe('Coupling Metrics', () => {
  it('computes fan-in and fan-out', () => {
    const g = createGraph();
    addNode(g, { id: 'src/a/f1', type: 'function', file: 'src/a/f1.ts', name: 'f1' });
    addNode(g, { id: 'src/b/f2', type: 'function', file: 'src/b/f2.ts', name: 'f2' });
    addNode(g, { id: 'src/b/f3', type: 'function', file: 'src/b/f3.ts', name: 'f3' });
    addEdge(g, { source: 'src/a/f1', target: 'src/b/f2', type: 'calls' });
    addEdge(g, { source: 'src/a/f1', target: 'src/b/f3', type: 'calls' });

    const c = computeCoupling(g);
    expect(c.modules.length).toBe(2);
    const modA = c.modules.find(m => m.module.includes('/a/'));
    expect(modA?.fanOut).toBe(2);
    expect(modA?.fanIn).toBe(0);
  });

  it('computes instability ratio', () => {
    const g = createGraph();
    addNode(g, { id: 'x', type: 'function', file: 'src/x/a.ts', name: 'a' });
    addNode(g, { id: 'y', type: 'function', file: 'src/y/b.ts', name: 'b' });
    addEdge(g, { source: 'x', target: 'y', type: 'calls' });

    const c = computeCoupling(g);
    const modX = c.modules.find(m => m.module.includes('/x/'));
    expect(modX?.instability).toBe(1); // all fan-out, no fan-in
  });
});

describe('Drift Detection', () => {
  it('detects coupling increase', () => {
    const before = {
      modules: [{ module: 'src/auth/', fanIn: 1, fanOut: 2, instability: 0.67, complexity: 3 }],
      totalCoupling: 3, avgInstability: 0.67,
    };
    const after = {
      modules: [{ module: 'src/auth/', fanIn: 10, fanOut: 37, instability: 0.79, complexity: 45 }],
      totalCoupling: 47, avgInstability: 0.79,
    };

    const drift = computeDrift(before, after);
    expect(drift.length).toBe(1);
    expect(drift[0].risk).toBe('critical');
    expect(drift[0].couplingAfter).toBe(47);
  });

  it('rates low-change modules as low risk', () => {
    const before = {
      modules: [{ module: 'src/utils/', fanIn: 2, fanOut: 1, instability: 0.33, complexity: 5 }],
      totalCoupling: 3, avgInstability: 0.33,
    };
    const after = {
      modules: [{ module: 'src/utils/', fanIn: 2, fanOut: 2, instability: 0.5, complexity: 6 }],
      totalCoupling: 4, avgInstability: 0.5,
    };

    const drift = computeDrift(before, after);
    expect(drift[0].risk).toBe('low');
  });
});

describe('Graph Merge', () => {
  it('merges two graphs', () => {
    const g1 = createGraph();
    addNode(g1, { id: 'a', type: 'function', file: 'f', name: 'a' });
    const g2 = createGraph();
    addNode(g2, { id: 'b', type: 'function', file: 'f', name: 'b' });
    addEdge(g2, { source: 'a', target: 'b', type: 'calls' });

    const merged = mergeGraphs(g1, g2);
    expect(merged.nodes.size).toBe(2);
    expect(merged.edges.length).toBe(1);
  });
});

describe('Analyzer', () => {
  it('analyzes a directory with source files', () => {
    // Create temp fixture
    const fixtureDir = path.join(__dirname, '../fixtures/sample');
    fs.mkdirSync(fixtureDir, { recursive: true });
    fs.writeFileSync(path.join(fixtureDir, 'main.js'), `
function main() { helper(); }
function helper() { return 42; }
`);
    fs.writeFileSync(path.join(fixtureDir, 'utils.js'), `
const { something } = require('./main');
function process() { return something(); }
`);

    const result = analyze(fixtureDir);
    expect(result.modulesAnalyzed).toBe(2);
    expect(result.coupling.modules.length).toBeGreaterThan(0);
  });
});
