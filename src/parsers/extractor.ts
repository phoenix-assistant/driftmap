/**
 * Tree-sitter based call graph and dependency extraction.
 * Supports JavaScript, TypeScript, and Python.
 */

import * as path from 'path';
import { Graph, createGraph, addNode, addEdge } from '../graph';

// Lazy-load tree-sitter to allow graceful fallback
let Parser: any;
let LangJS: any;
let LangTS: any;
let LangPython: any;

function loadTreeSitter() {
  if (Parser) return true;
  try {
    Parser = require('tree-sitter');
    LangJS = require('tree-sitter-javascript');
    LangTS = require('tree-sitter-typescript').typescript;
    LangPython = require('tree-sitter-python');
    return true;
  } catch {
    return false;
  }
}

function getLang(ext: string) {
  switch (ext) {
    case '.js': case '.jsx': case '.mjs': case '.cjs': return LangJS;
    case '.ts': case '.tsx': return LangTS;
    case '.py': return LangPython;
    default: return null;
  }
}

/**
 * Extract call graph from source code using tree-sitter.
 */
export function extractCallGraph(filePath: string, source: string): Graph {
  const g = createGraph();
  const ext = path.extname(filePath);

  if (loadTreeSitter()) {
    return extractWithTreeSitter(filePath, source, ext, g);
  }
  // Fallback: regex-based extraction
  return extractWithRegex(filePath, source, ext, g);
}

function extractWithTreeSitter(filePath: string, source: string, ext: string, g: Graph): Graph {
  const lang = getLang(ext);
  if (!lang) return g;

  const parser = new Parser();
  parser.setLanguage(lang);
  const tree = parser.parse(source);

  const functions: string[] = [];

  function walk(node: any, currentFn: string | null) {
    const type = node.type;

    // Detect function declarations
    if (type === 'function_declaration' || type === 'method_definition' ||
        type === 'function_definition' || type === 'arrow_function') {
      let name = 'anonymous';
      const nameNode = node.childForFieldName?.('name');
      if (nameNode) name = nameNode.text;
      // For arrow functions assigned to variables
      if (type === 'arrow_function' && node.parent?.type === 'variable_declarator') {
        const idNode = node.parent.childForFieldName?.('name');
        if (idNode) name = idNode.text;
      }

      const nodeId = `${filePath}:${name}`;
      addNode(g, { id: nodeId, type: 'function', file: filePath, name });
      functions.push(nodeId);

      for (let i = 0; i < node.childCount; i++) {
        walk(node.child(i), nodeId);
      }
      return;
    }

    // Detect function calls
    if (type === 'call_expression' && currentFn) {
      const fnNode = node.childForFieldName?.('function');
      if (fnNode) {
        let calledName = fnNode.text;
        // Simplify member expressions
        if (fnNode.type === 'member_expression') {
          const prop = fnNode.childForFieldName?.('property');
          if (prop) calledName = prop.text;
        }
        const targetId = `${filePath}:${calledName}`;
        addEdge(g, { source: currentFn, target: targetId, type: 'calls' });
      }
    }

    for (let i = 0; i < node.childCount; i++) {
      walk(node.child(i), currentFn);
    }
  }

  walk(tree.rootNode, null);
  return g;
}

function extractWithRegex(filePath: string, source: string, ext: string, g: Graph): Graph {
  const isPython = ext === '.py';
  const fnPattern = isPython
    ? /(?:def|class)\s+(\w+)/g
    : /(?:function\s+(\w+)|(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s+)?(?:function|\(.*?\)\s*=>))/g;

  const callPattern = /(\w+)\s*\(/g;

  const lines = source.split('\n');
  const declaredFns: string[] = [];

  // First pass: find all function declarations
  let match;
  while ((match = fnPattern.exec(source)) !== null) {
    const name = match[1] || match[2];
    if (name) {
      const nodeId = `${filePath}:${name}`;
      addNode(g, { id: nodeId, type: 'function', file: filePath, name });
      declaredFns.push(name);
    }
  }

  // Second pass: find calls within functions (simplified)
  // We attribute calls to the nearest preceding function
  let currentFn: string | null = null;
  for (const line of lines) {
    const fnMatch = isPython ? line.match(/def\s+(\w+)/) : line.match(/function\s+(\w+)/);
    if (fnMatch) currentFn = fnMatch[1];

    if (currentFn) {
      let cm;
      while ((cm = callPattern.exec(line)) !== null) {
        const calledName = cm[1];
        if (calledName !== currentFn && calledName !== 'if' && calledName !== 'for' && calledName !== 'while') {
          addEdge(g, {
            source: `${filePath}:${currentFn}`,
            target: `${filePath}:${calledName}`,
            type: 'calls'
          });
        }
      }
    }
  }

  return g;
}

/**
 * Extract dependency/import graph from source code.
 */
export function extractDependencyGraph(filePath: string, source: string): Graph {
  const g = createGraph();
  const ext = path.extname(filePath);
  const dir = path.dirname(filePath);

  addNode(g, { id: filePath, type: 'module', file: filePath, name: path.basename(filePath) });

  const patterns = [
    /import\s+.*?\s+from\s+['"](.+?)['"]/g,
    /import\s*\(['"](.+?)['"]\)/g,
    /require\s*\(['"](.+?)['"]\)/g,
    /from\s+['"](.+?)['"]\s+import/g, // Python
  ];

  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(source)) !== null) {
      const dep = match[1];
      const isRelative = dep.startsWith('.');
      const resolvedDep = isRelative ? path.resolve(dir, dep) : dep;
      const depId = isRelative ? resolvedDep : `pkg:${dep}`;

      addNode(g, { id: depId, type: 'module', file: resolvedDep, name: dep });
      addEdge(g, { source: filePath, target: depId, type: 'imports' });
    }
  }

  return g;
}
