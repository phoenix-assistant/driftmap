#!/usr/bin/env node

import { Command } from 'commander';
import chalk from 'chalk';
import { analyze, compare, report } from '../analyzer';

const program = new Command();

program
  .name('driftmap')
  .description('Architectural Drift Detection — track structural changes in your codebase')
  .version('1.0.0');

program
  .command('analyze <dir>')
  .description('Analyze current architecture snapshot')
  .option('-o, --output <format>', 'Output format: json or text', 'text')
  .action((dir: string, opts: { output: string }) => {
    const result = analyze(dir);

    if (opts.output === 'json') {
      console.log(JSON.stringify({
        modulesAnalyzed: result.modulesAnalyzed,
        totalCoupling: result.coupling.totalCoupling,
        avgInstability: Math.round(result.coupling.avgInstability * 100) / 100,
        modules: result.coupling.modules,
      }, null, 2));
      return;
    }

    console.log(chalk.bold('\n📐 Architecture Snapshot\n'));
    console.log(`  Files analyzed: ${chalk.cyan(result.modulesAnalyzed)}`);
    console.log(`  Total coupling: ${chalk.yellow(result.coupling.totalCoupling)}`);
    console.log(`  Avg instability: ${chalk.yellow(result.coupling.avgInstability.toFixed(2))}`);
    console.log();

    if (result.coupling.modules.length > 0) {
      console.log(chalk.bold('  Modules:'));
      for (const m of result.coupling.modules.sort((a, b) => b.fanIn + b.fanOut - a.fanIn - a.fanOut).slice(0, 15)) {
        const label = m.instability > 0.7 ? chalk.red('⚠') : m.instability > 0.4 ? chalk.yellow('●') : chalk.green('●');
        console.log(`  ${label} ${m.module}  fan-in:${m.fanIn} fan-out:${m.fanOut} instability:${m.instability.toFixed(2)}`);
      }
    }
    console.log();
  });

program
  .command('compare <commit-a> <commit-b>')
  .description('Compare architecture between two commits')
  .option('-d, --dir <dir>', 'Repository directory', '.')
  .option('-o, --output <format>', 'Output format: json or text', 'text')
  .action(async (commitA: string, commitB: string, opts: { dir: string; output: string }) => {
    const result = await compare(opts.dir, commitA, commitB);

    if (opts.output === 'json') {
      console.log(JSON.stringify({
        graphDiff: result.graphDiff,
        drift: result.drift.slice(0, 20),
      }, null, 2));
      return;
    }

    console.log(chalk.bold('\n🔀 Architecture Comparison\n'));
    console.log(`  ${chalk.dim(commitA.slice(0, 8))} → ${chalk.cyan(commitB.slice(0, 8))}`);
    console.log(`  Nodes: ${chalk.green('+' + result.graphDiff.nodesAdded)} ${chalk.red('-' + result.graphDiff.nodesRemoved)}`);
    console.log(`  Edges: ${chalk.green('+' + result.graphDiff.edgesAdded)} ${chalk.red('-' + result.graphDiff.edgesRemoved)}`);
    console.log(`  Similarity: ${chalk.yellow((result.graphDiff.similarity * 100).toFixed(1) + '%')}`);
    console.log();

    const hotspots = result.drift.filter(d => d.risk !== 'low').slice(0, 10);
    if (hotspots.length > 0) {
      console.log(chalk.bold('  Drift Hotspots:'));
      for (const d of hotspots) {
        const riskColor = d.risk === 'critical' ? chalk.red : d.risk === 'high' ? chalk.yellow : chalk.white;
        console.log(`  ${riskColor(`[${d.risk.toUpperCase()}]`)} ${d.module}`);
        console.log(`    coupling: ${d.couplingBefore} → ${d.couplingAfter} (${d.couplingIncrease})`);
        if (d.recommendation) console.log(`    ${chalk.dim(d.recommendation)}`);
      }
    }
    console.log();
  });

program
  .command('report')
  .description('Generate drift report over time')
  .option('-d, --dir <dir>', 'Repository directory', '.')
  .option('--since <period>', 'Time period (e.g. 30d, 7d, 90d)', '30d')
  .option('-o, --output <format>', 'Output format: json or text', 'text')
  .action(async (opts: { dir: string; since: string; output: string }) => {
    // Convert "30d" to date string
    const match = opts.since.match(/^(\d+)d$/);
    const days = match ? parseInt(match[1]) : 30;
    const sinceDate = new Date(Date.now() - days * 86400000).toISOString().split('T')[0];

    const result = await report(opts.dir, sinceDate);

    if (opts.output === 'json') {
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    console.log(chalk.bold('\n📊 Drift Report\n'));
    console.log(`  Period: ${result.period.from} → ${result.period.to}`);
    console.log(`  Modules: ${chalk.cyan(result.modulesAnalyzed)}`);
    console.log(`  Drift Score: ${driftBadge(result.driftScore)}`);
    console.log();

    if (result.hotspots.length > 0) {
      console.log(chalk.bold('  Hotspots:'));
      for (const h of result.hotspots) {
        const riskColor = h.risk === 'critical' ? chalk.red : h.risk === 'high' ? chalk.yellow : chalk.white;
        console.log(`  ${riskColor(`[${h.risk.toUpperCase()}]`)} ${h.module}`);
        console.log(`    coupling: ${h.coupling_before} → ${h.coupling_after} (${h.coupling_increase})`);
        console.log(`    complexity: ${h.complexity_delta}`);
        if (h.recommendation) console.log(`    ${chalk.dim(h.recommendation)}`);
      }
    } else {
      console.log(chalk.green('  ✓ No significant drift detected'));
    }

    console.log();
    console.log(`  Graph changes: +${result.graphDiff.nodes_added}/-${result.graphDiff.nodes_removed} nodes, +${result.graphDiff.edges_added}/-${result.graphDiff.edges_removed} edges`);
    console.log();
  });

function driftBadge(score: number): string {
  if (score > 10) return chalk.red.bold(`${score} 🔴 CRITICAL`);
  if (score > 5) return chalk.yellow.bold(`${score} 🟡 HIGH`);
  if (score > 2) return chalk.yellow(`${score} 🟠 MEDIUM`);
  return chalk.green(`${score} 🟢 LOW`);
}

program.parse();
