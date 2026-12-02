import { redactSensitiveText } from './security.ts';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface StructuredLogEvent {
  timestamp: string;
  level: LogLevel;
  message: string;
  requestId?: string;
  method?: string;
  path?: string;
  statusCode?: number;
  latencyMs?: number;
  tenantId?: string;
  userId?: string;
  errorCode?: string;
  meta?: Record<string, unknown>;
}

interface RecentErrorSummary {
  timestamp: string;
  requestId?: string;
  path?: string;
  statusCode: number;
  errorCode: string;
  message: string;
}

class RuntimeMonitor {
  private readonly startedAt = Date.now();
  private requestsTotal = 0;
  private errors4xx = 0;
  private errors5xx = 0;
  private latencySamples: number[] = [];
  private recentErrors: RecentErrorSummary[] = [];

  recordHttpRequest(params: {
    statusCode: number;
    latencyMs: number;
    requestId?: string;
    path?: string;
    errorMessage?: string;
    errorCode?: string;
  }): void {
    this.requestsTotal += 1;
    if (params.statusCode >= 400 && params.statusCode < 500) {
      this.errors4xx += 1;
    } else if (params.statusCode >= 500) {
      this.errors5xx += 1;
      this.recentErrors.unshift({
        timestamp: new Date().toISOString(),
        requestId: params.requestId,
        path: params.path,
        statusCode: params.statusCode,
        errorCode: params.errorCode || 'INTERNAL_ERROR',
        message: redactSensitiveText(params.errorMessage || 'Internal server error').slice(0, 200),
      });
      if (this.recentErrors.length > 25) {
        this.recentErrors.length = 25;
      }
    }

    this.latencySamples.push(params.latencyMs);
    if (this.latencySamples.length > 200) {
      this.latencySamples.shift();
    }
  }

  getSnapshot() {
    const sorted = [...this.latencySamples].sort((a, b) => a - b);
    const p95Idx = sorted.length > 0 ? Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95)) : 0;
    const avgMs =
      sorted.length > 0 ? Math.round(sorted.reduce((sum, v) => sum + v, 0) / sorted.length) : 0;
    return {
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      requestsTotal: this.requestsTotal,
      errors4xx: this.errors4xx,
      errors5xx: this.errors5xx,
      latencyAvgMs: avgMs,
      latencyP95Ms: sorted[p95Idx] ?? 0,
      recentServerErrors: [...this.recentErrors],
      memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      nodeVersion: process.version,
    };
  }

  reset(): void {
    this.requestsTotal = 0;
    this.errors4xx = 0;
    this.errors5xx = 0;
    this.latencySamples = [];
    this.recentErrors = [];
  }
}

export const monitor = new RuntimeMonitor();

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function getConfiguredLogLevel(): LogLevel {
  const raw = (process.env.LOG_LEVEL || 'info').trim().toLowerCase();
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') {
    return raw;
  }
  return 'info';
}

export function logStructured(level: LogLevel, message: string, fields: Omit<StructuredLogEvent, 'timestamp' | 'level' | 'message'> = {}): void {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST === 'true') {
    if (level !== 'error') return;
  }
  const minLevel = getConfiguredLogLevel();
  if (LEVEL_RANK[level] < LEVEL_RANK[minLevel]) return;

  const entry: StructuredLogEvent = {
    timestamp: new Date().toISOString(),
    level,
    message: redactSensitiveText(message),
    ...fields,
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}
