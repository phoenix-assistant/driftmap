// Graph data structures used throughout driftmap

export interface GraphNode {
  id: string;
  type: 'function' | 'module' | 'class';
  file: string;
  name: string;
}

export interface GraphEdge {
  source: string;
  target: string;
  type: 'calls' | 'imports' | 'extends';
}

export interface Graph {
  nodes: Map<string, GraphNode>;
  edges: GraphEdge[];
}

export function createGraph(): Graph {
  return { nodes: new Map(), edges: [] };
}

export function addNode(g: Graph, node: GraphNode): void {
  g.nodes.set(node.id, node);
}

export function addEdge(g: Graph, edge: GraphEdge): void {
  g.edges.push(edge);
}

export function mergeGraphs(a: Graph, b: Graph): Graph {
  const merged = createGraph();
  for (const [id, node] of a.nodes) merged.nodes.set(id, node);
  for (const [id, node] of b.nodes) merged.nodes.set(id, node);
  merged.edges = [...a.edges, ...b.edges];
  return merged;
}
