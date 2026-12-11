import { LoggerService } from '@nestjs/common';

export type LogLevel = 'error' | 'warn' | 'log' | 'debug' | 'verbose';
const ORDER: LogLevel[] = ['error', 'warn', 'log', 'debug', 'verbose'];

/** LOG_LEVEL is the lowest-priority level that is written. Default: debug in dev, log (info) in production. */
export function parseLogLevel(env: Record<string, string | undefined>): LogLevel {
  const raw = (env.LOG_LEVEL ?? '').trim().toLowerCase();
  const wanted = raw === 'info' ? 'log' : raw;
  if ((ORDER as string[]).includes(wanted)) return wanted as LogLevel;
  return env.NODE_ENV === 'production' ? 'log' : 'debug';
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const stamp = (d: Date) =>
  `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${pad(d.getUTCMilliseconds(), 3)}`;

/**
 * Plain one-line format for `docker compose logs api` (no colors): `2026-12-05 08:09:10.123 LOG   [HTTP] message`.
 * An error's stack follows the message on the next lines. Timestamps are UTC.
 */
export class AppLogger implements LoggerService {
  constructor(
    private readonly level: LogLevel = parseLogLevel(process.env),
    private readonly write: (line: string) => void = (line) => process.stdout.write(line + '\n'),
    private readonly now: () => Date = () => new Date(),
  ) {}

  private emit(level: LogLevel, message: unknown, params: unknown[], withStack = false) {
    if (ORDER.indexOf(level) > ORDER.indexOf(this.level)) return;
    const strings = params.filter((p): p is string => typeof p === 'string');
    const context = strings[strings.length - 1];
    // The stack's first line repeats the message; keep only the frames.
    const frames = withStack && strings.length > 1 ? strings[0].split('\n').filter((l) => /^\s+at /.test(l)).join('\n') : '';
    const stack = frames || (withStack && strings.length > 1 ? strings[0] : undefined);
    const text = typeof message === 'string' ? message : message instanceof Error ? `${message.name}: ${message.message}` : JSON.stringify(message);
    const ctx = context ? `[${context}] ` : '';
    const name = (level === 'log' ? 'LOG' : level.toUpperCase()).padEnd(5);
    this.write(`${stamp(this.now())} ${name} ${ctx}${text}${stack ? '\n' + stack : ''}`);
  }

  log(message: unknown, ...params: unknown[]) { this.emit('log', message, params); }
  warn(message: unknown, ...params: unknown[]) { this.emit('warn', message, params); }
  error(message: unknown, ...params: unknown[]) { this.emit('error', message, params, true); }
  debug(message: unknown, ...params: unknown[]) { this.emit('debug', message, params); }
  verbose(message: unknown, ...params: unknown[]) { this.emit('verbose', message, params); }
}
