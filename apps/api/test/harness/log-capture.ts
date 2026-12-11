import { Logger, LoggerService } from '@nestjs/common';

export interface LogLine { level: string; context?: string; message: string; trace?: string }

/** Captures every Nest Logger call (all levels) while a test runs; restore() puts the previous logger back. */
export function captureLogs() {
  const lines: LogLine[] = [];
  const push = (level: string) => (message: any, ...rest: any[]) => {
    const text = typeof message === 'string' ? message : JSON.stringify(message);
    const last = rest[rest.length - 1];
    lines.push({ level, message: text, context: typeof last === 'string' ? last : undefined, trace: level === 'error' && rest.length > 1 ? String(rest[0]) : undefined });
  };
  const sink: LoggerService = { log: push('log'), error: push('error'), warn: push('warn'), debug: push('debug'), verbose: push('verbose') };
  Logger.overrideLogger(sink);
  return {
    lines,
    text: () => lines.map((l) => `${l.level} ${l.context ?? ''} ${l.message} ${l.trace ?? ''}`).join('\n'),
    clear: () => { lines.length = 0; },
    restore: () => Logger.overrideLogger(['error', 'warn', 'log']),
  };
}
