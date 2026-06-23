import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { CodexBarClaudeUsageProvider, sameUsage } from '../src/usage';

function writeHistory(body: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), 'claude-pets-usage-'));
  const file = join(dir, 'claude.json');
  writeFileSync(file, JSON.stringify(body));
  return file;
}

test('CodexBarClaudeUsageProvider 读取 Claude preferred account 的 5H LIMIT 和 WEEKLY 最新用量', () => {
  const historyPath = writeHistory({
    version: 1,
    preferredAccountKey: 'claude:preferred',
    accounts: {
      'claude:other': [
        {
          name: 'session',
          windowMinutes: 300,
          entries: [{ capturedAt: '2026-01-01T00:00:00Z', resetsAt: '2026-01-01T01:00:00Z', usedPercent: 99 }],
        },
      ],
      'claude:preferred': [
        {
          name: 'session',
          windowMinutes: 300,
          entries: [
            { capturedAt: '2026-01-01T00:10:00Z', resetsAt: '2026-01-01T04:37:00Z', usedPercent: 12.2 },
            { capturedAt: '2026-01-01T00:20:00Z', resetsAt: '2026-01-01T04:37:00Z', usedPercent: 19.2 },
          ],
        },
        {
          name: 'weekly',
          windowMinutes: 10080,
          entries: [{ capturedAt: '2026-01-01T00:20:00Z', resetsAt: '2026-01-03T18:58:00Z', usedPercent: 11.4 }],
        },
        {
          name: 'session',
          windowMinutes: 43200,
          entries: [{ capturedAt: '2026-01-01T00:20:00Z', resetsAt: '2026-02-01T00:00:00Z', usedPercent: 55 }],
        },
      ],
    },
  });

  const provider = new CodexBarClaudeUsageProvider({
    historyPath,
    now: () => Date.parse('2026-01-01T00:00:00Z'),
  });

  assert.deepEqual(provider.read(), {
    source: 'claude',
    fiveHour: {
      name: '5H LIMIT',
      pct: 19,
      resetMinutes: 277,
      capturedAt: '2026-01-01T00:20:00Z',
      resetsAt: '2026-01-01T04:37:00Z',
    },
    weekly: {
      name: 'WEEKLY',
      pct: 11,
      resetMinutes: 4018,
      capturedAt: '2026-01-01T00:20:00Z',
      resetsAt: '2026-01-03T18:58:00Z',
    },
  });
});

test('CodexBarClaudeUsageProvider 对缺文件和坏 JSON 返回 null', () => {
  assert.equal(new CodexBarClaudeUsageProvider({ historyPath: '/no/such/file' }).read(), null);

  const dir = mkdtempSync(join(tmpdir(), 'claude-pets-usage-'));
  const file = join(dir, 'claude.json');
  writeFileSync(file, '{not json');
  assert.equal(new CodexBarClaudeUsageProvider({ historyPath: file }).read(), null);
});

test('sameUsage 比较显示相关字段', () => {
  const a = {
    source: 'claude' as const,
    fiveHour: { name: '5H LIMIT' as const, pct: 1, resetMinutes: 2, capturedAt: 'a', resetsAt: 'b' },
    weekly: null,
  };
  const b = {
    source: 'claude' as const,
    fiveHour: { name: '5H LIMIT' as const, pct: 1, resetMinutes: 2, capturedAt: 'a', resetsAt: 'b' },
    weekly: null,
  };
  const c = {
    source: 'claude' as const,
    fiveHour: { name: '5H LIMIT' as const, pct: 2, resetMinutes: 2, capturedAt: 'a', resetsAt: 'b' },
    weekly: null,
  };

  assert.equal(sameUsage(a, b), true);
  assert.equal(sameUsage(a, c), false);
});
