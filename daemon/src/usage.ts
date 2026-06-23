import { readFileSync } from 'fs';
import type { UsageGauge, UsageSnapshot } from './types';

interface CodexBarEntry {
  capturedAt?: unknown;
  resetsAt?: unknown;
  usedPercent?: unknown;
}

interface CodexBarWindow {
  name?: unknown;
  windowMinutes?: unknown;
  entries?: unknown;
}

interface CodexBarHistory {
  accounts?: unknown;
  preferredAccountKey?: unknown;
}

export interface UsageProviderOptions {
  historyPath: string;
  now?: () => number;
}

export class CodexBarClaudeUsageProvider {
  private readonly historyPath: string;
  private readonly now: () => number;

  constructor(options: UsageProviderOptions) {
    this.historyPath = options.historyPath;
    this.now = options.now ?? Date.now;
  }

  read(): UsageSnapshot | null {
    let raw: string;
    try {
      raw = readFileSync(this.historyPath, 'utf8');
    } catch {
      return null;
    }

    let parsed: CodexBarHistory;
    try {
      parsed = JSON.parse(raw) as CodexBarHistory;
    } catch {
      return null;
    }

    const windows = this.selectWindows(parsed);
    if (!windows) return null;

    const fiveHour = this.windowToGauge(windows.fiveHour, '5H LIMIT');
    const weekly = this.windowToGauge(windows.weekly, 'WEEKLY');
    if (!fiveHour && !weekly) return null;

    return { source: 'claude', fiveHour, weekly };
  }

  private selectWindows(history: CodexBarHistory): { fiveHour?: CodexBarWindow; weekly?: CodexBarWindow } | null {
    if (!isRecord(history.accounts)) return null;
    const accountWindows = this.selectAccountWindows(history.accounts, history.preferredAccountKey);
    if (!accountWindows) return null;

    let fiveHour: CodexBarWindow | undefined;
    let weekly: CodexBarWindow | undefined;
    for (const window of accountWindows) {
      if (!isRecord(window)) continue;
      const w = window as CodexBarWindow;
      if (w.windowMinutes === 300) fiveHour = w;
      if (w.windowMinutes === 10080 && w.name === 'weekly') weekly = w;
    }
    return { fiveHour, weekly };
  }

  private selectAccountWindows(accounts: Record<string, unknown>, preferredAccountKey: unknown): CodexBarWindow[] | null {
    if (typeof preferredAccountKey === 'string' && Array.isArray(accounts[preferredAccountKey])) {
      return accounts[preferredAccountKey] as CodexBarWindow[];
    }

    for (const value of Object.values(accounts)) {
      if (Array.isArray(value)) return value as CodexBarWindow[];
    }
    return null;
  }

  private windowToGauge(window: CodexBarWindow | undefined, name: UsageGauge['name']): UsageGauge | null {
    if (!window || !Array.isArray(window.entries)) return null;
    const latest = latestEntry(window.entries);
    if (!latest) return null;

    const pct = clampPercent(latest.usedPercent);
    if (pct == null) return null;

    const resetsAt = typeof latest.resetsAt === 'string' ? latest.resetsAt : null;
    return {
      name,
      pct,
      resetMinutes: resetMinutesFrom(resetsAt, this.now()),
      capturedAt: typeof latest.capturedAt === 'string' ? latest.capturedAt : null,
      resetsAt,
    };
  }
}

export function sameUsage(a: UsageSnapshot | null, b: UsageSnapshot | null): boolean {
  return usageKey(a) === usageKey(b);
}

function usageKey(snapshot: UsageSnapshot | null): string {
  if (!snapshot) return 'null';
  return JSON.stringify({
    fiveHour: compactGauge(snapshot.fiveHour),
    weekly: compactGauge(snapshot.weekly),
  });
}

function compactGauge(gauge: UsageGauge | null): unknown {
  if (!gauge) return null;
  return {
    pct: gauge.pct,
    resetMinutes: gauge.resetMinutes,
    capturedAt: gauge.capturedAt,
    resetsAt: gauge.resetsAt,
  };
}

function latestEntry(entries: unknown[]): CodexBarEntry | null {
  let latest: CodexBarEntry | null = null;
  let latestTs = -Infinity;

  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const candidate = entry as CodexBarEntry;
    const ts = typeof candidate.capturedAt === 'string' ? Date.parse(candidate.capturedAt) : NaN;
    if (!Number.isFinite(ts)) continue;
    if (ts >= latestTs) {
      latestTs = ts;
      latest = candidate;
    }
  }

  return latest;
}

function clampPercent(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function resetMinutesFrom(resetsAt: string | null, now: number): number | null {
  if (!resetsAt) return null;
  const resetMs = Date.parse(resetsAt);
  if (!Number.isFinite(resetMs)) return null;
  return Math.max(0, Math.ceil((resetMs - now) / 60000));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
