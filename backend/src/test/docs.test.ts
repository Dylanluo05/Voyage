/**
 * The project's documentation is its memory between chats. Two things make that memory fail:
 * the always-loaded files grow until they waste context, and references rot. These tests keep both in check.
 * If one fails, move detail out of the always-loaded files (into docs/) rather than raising a limit.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

const repo = (...p: string[]) => resolve(__dirname, '../../..', ...p);
const read = (...p: string[]) => readFileSync(repo(...p), 'utf8');
const lines = (text: string) => text.replace(/\n$/, '').split('\n').length;

const BUDGET = {
  claudeMdLines: 120,
  claudeMdBytes: 9_000,
  statusLines: 70,
  progressBytes: 20_000,
  decisionEntryLines: 10,
};

describe('always-loaded docs stay small', () => {
  it(`CLAUDE.md is at most ${BUDGET.claudeMdLines} lines and ${BUDGET.claudeMdBytes} bytes`, () => {
    const text = read('CLAUDE.md');
    expect(lines(text)).toBeLessThanOrEqual(BUDGET.claudeMdLines);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(BUDGET.claudeMdBytes);
  });

  it(`docs/STATUS.md is at most ${BUDGET.statusLines} lines and says when it was last updated`, () => {
    const text = read('docs/STATUS.md');
    expect(lines(text)).toBeLessThanOrEqual(BUDGET.statusLines);
    expect(text).toMatch(/Last updated: \*\*\d{4}-\d{2}-\d{2}\*\*/);
  });

  it('CLAUDE.md pulls in STATUS.md automatically, and nothing else', () => {
    const imports = [...read('CLAUDE.md').matchAll(/^@(\S+)$/gm)].map((m) => m[1]);
    expect(imports).toEqual(['docs/STATUS.md']);
  });

  it(`PROGRESS.md is at most ${BUDGET.progressBytes} bytes (move older entries to docs/archive/)`, () => {
    expect(statSync(repo('PROGRESS.md')).size).toBeLessThanOrEqual(BUDGET.progressBytes);
  });

  it('the archive exists and PROGRESS.md points to it', () => {
    expect(existsSync(repo('docs/archive/PROGRESS-through-2026-10.md'))).toBe(true);
    expect(read('PROGRESS.md')).toContain('docs/archive/');
  });
});

describe('the docs index in CLAUDE.md is accurate', () => {
  const claude = read('CLAUDE.md');
  const docsOnDisk = readdirSync(repo('docs')).filter((f) => f.endsWith('.md'));

  it('every doc in docs/ is listed in CLAUDE.md, so none is orphaned', () => {
    for (const file of docsOnDisk) expect(claude, `docs/${file} is not mentioned in CLAUDE.md`).toContain(`docs/${file}`);
  });

  it('every file CLAUDE.md points at exists', () => {
    const refs = new Set([...claude.matchAll(/`((?:docs\/)?[A-Za-z0-9_./-]+\.md)`/g)].map((m) => m[1]));
    expect(refs.size).toBeGreaterThan(5);
    for (const ref of refs) expect(existsSync(repo(ref)), `CLAUDE.md mentions ${ref}, which does not exist`).toBe(true);
  });

  it('the /wrap-up command exists and names the files it maintains', () => {
    const cmd = read('.claude/commands/wrap-up.md');
    for (const f of ['docs/STATUS.md', 'docs/DECISIONS.md', 'PROGRESS.md', 'TESTING.md']) expect(cmd).toContain(f);
  });
});

describe('docs/DECISIONS.md', () => {
  const text = read('docs/DECISIONS.md');
  const indexIds = [...text.matchAll(/^\| (D-\d{3}) \|/gm)].map((m) => m[1]);
  const headingIds = [...text.matchAll(/^### (D-\d{3}) /gm)].map((m) => m[1]);

  it('has an index row for every entry and an entry for every row, with unique ids', () => {
    expect(indexIds.length).toBeGreaterThan(20);
    expect(new Set(indexIds).size).toBe(indexIds.length);
    expect([...indexIds].sort()).toEqual([...headingIds].sort());
  });

  it('numbers decisions without gaps', () => {
    const numbers = indexIds.map((id) => Number(id.slice(2))).sort((a, b) => a - b);
    numbers.forEach((n, i) => expect(n).toBe(i + 1));
  });

  it(`keeps each entry short (at most ${BUDGET.decisionEntryLines} lines), so the log stays cheap to read`, () => {
    const sections = text.split(/^### /m).slice(1);
    for (const section of sections) {
      const body = section.replace(/^## .*$/gm, '').trimEnd();
      expect(lines(body), `${section.split('\n')[0]} is too long`).toBeLessThanOrEqual(BUDGET.decisionEntryLines);
    }
  });
});

describe('cross-references between docs resolve', () => {
  const known = new Set([...read('docs/DECISIONS.md').matchAll(/^### (D-\d{3}) /gm)].map((m) => m[1]));
  const files = ['CLAUDE.md', 'TESTING.md', 'docs/ARCHITECTURE.md', 'docs/DESIGN.md', 'docs/MOBILE.md', 'docs/STATUS.md'];

  it.each(files)('%s only cites decisions that exist', (file) => {
    for (const id of new Set(read(file).match(/\bD-\d{3}\b/g) ?? [])) {
      expect(known.has(id), `${file} cites ${id}, which is not in docs/DECISIONS.md`).toBe(true);
    }
  });

  it.each(['docs/ARCHITECTURE.md', 'docs/DESIGN.md', 'docs/MOBILE.md', 'docs/DECISIONS.md', 'docs/STATUS.md', 'TESTING.md'])(
    '%s only links to files that exist',
    (file) => {
      for (const ref of new Set([...read(file).matchAll(/`((?:docs\/|frontend\/|backend\/|scripts\/|e2e\/)[A-Za-z0-9_./-]+\.(?:md|ts|tsx|mjs|sh|yml|json))`/g)].map((m) => m[1]))) {
        expect(existsSync(repo(ref)), `${file} references ${ref}, which does not exist`).toBe(true);
      }
    },
  );
});
