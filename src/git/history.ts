/**
 * Git integration for temporal analysis.
 * Uses simple-git to traverse history and extract snapshots.
 */

import * as path from 'path';
import * as fs from 'fs';

let simpleGit: any;
try {
  simpleGit = require('simple-git');
} catch {
  // Will use fallback
}

export interface CommitInfo {
  hash: string;
  date: string;
  message: string;
  author: string;
}

/**
 * Get commits in a date range.
 */
export async function getCommits(repoDir: string, since?: string, until?: string): Promise<CommitInfo[]> {
  if (!simpleGit) return getCommitsFallback(repoDir, since);

  const git = simpleGit(repoDir);
  const args: string[] = ['--format=%H|%aI|%s|%an'];
  if (since) args.push(`--since=${since}`);
  if (until) args.push(`--until=${until}`);

  try {
    const log = await git.log(args.length > 1 ? { '--since': since, '--until': until } : undefined);
    return log.all.map((c: any) => ({
      hash: c.hash,
      date: c.date,
      message: c.message,
      author: c.author_name,
    }));
  } catch {
    return getCommitsFallback(repoDir, since);
  }
}

function getCommitsFallback(repoDir: string, since?: string): CommitInfo[] {
  try {
    const { execSync } = require('child_process');
    const sinceArg = since ? `--since="${since}"` : '';
    const result = execSync(
      `git log --format="%H|%aI|%s|%an" ${sinceArg}`,
      { cwd: repoDir, encoding: 'utf-8', timeout: 30000 }
    );
    return result.trim().split('\n').filter(Boolean).map((line: string) => {
      const [hash, date, message, author] = line.split('|');
      return { hash, date, message, author };
    });
  } catch {
    return [];
  }
}

/**
 * Get file contents at a specific commit.
 */
export async function getFileAtCommit(repoDir: string, filePath: string, commitHash: string): Promise<string | null> {
  try {
    const { execSync } = require('child_process');
    return execSync(`git show ${commitHash}:${filePath}`, {
      cwd: repoDir, encoding: 'utf-8', timeout: 10000,
    });
  } catch {
    return null;
  }
}

/**
 * Get list of tracked files at a commit, filtered by extension.
 */
export async function getFilesAtCommit(repoDir: string, commitHash: string, extensions: string[] = ['.ts', '.js', '.py']): Promise<string[]> {
  try {
    const { execSync } = require('child_process');
    const result = execSync(`git ls-tree -r --name-only ${commitHash}`, {
      cwd: repoDir, encoding: 'utf-8', timeout: 10000,
    });
    return result.trim().split('\n').filter((f: string) =>
      extensions.some(ext => f.endsWith(ext))
    );
  } catch {
    return [];
  }
}

/**
 * Count how many times each directory was modified in the given commits.
 */
export async function getChangeFrequency(repoDir: string, since?: string): Promise<Map<string, number>> {
  const freq = new Map<string, number>();
  try {
    const { execSync } = require('child_process');
    const sinceArg = since ? `--since="${since}"` : '';
    const result = execSync(
      `git log --name-only --format="" ${sinceArg}`,
      { cwd: repoDir, encoding: 'utf-8', timeout: 30000 }
    );
    for (const file of result.split('\n').filter(Boolean)) {
      const dir = path.dirname(file) + '/';
      freq.set(dir, (freq.get(dir) || 0) + 1);
    }
  } catch {}
  return freq;
}
