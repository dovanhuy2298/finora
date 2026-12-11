import { AppLogger, LogLevel, parseLogLevel } from '../src/logging/app-logger';

describe('log configuration', () => {
  it('LOG_LEVEL picks the lowest level written; default is debug outside production', () => {
    expect(parseLogLevel({ LOG_LEVEL: 'warn' })).toBe('warn');
    expect(parseLogLevel({ LOG_LEVEL: 'INFO' })).toBe('log');
    expect(parseLogLevel({ LOG_LEVEL: 'verbose' })).toBe('verbose');
    expect(parseLogLevel({})).toBe('debug');
    expect(parseLogLevel({ LOG_LEVEL: '' })).toBe('debug');
    expect(parseLogLevel({ LOG_LEVEL: 'nonsense' })).toBe('debug');
    expect(parseLogLevel({ NODE_ENV: 'production' })).toBe('log');
  });

  const make = (level: LogLevel) => {
    const out: string[] = [];
    const logger = new AppLogger(level, (line) => out.push(line), () => new Date('2026-12-05T08:09:10.123Z'));
    return { out, logger };
  };

  it('writes one readable line with a timestamp, level and context', () => {
    const { out, logger } = make('debug');
    logger.log('GET /health 200 3ms', 'HTTP');
    logger.warn('GET /x 404 1ms NotFoundException', 'HTTP');
    expect(out).toEqual([
      '2026-12-05 08:09:10.123 LOG   [HTTP] GET /health 200 3ms',
      '2026-12-05 08:09:10.123 WARN  [HTTP] GET /x 404 1ms NotFoundException',
    ]);
  });

  it('puts a stack on the lines after the message', () => {
    const { out, logger } = make('debug');
    logger.error('GET /y Error: boom', 'Error: boom\n    at f (x.ts:1:1)', 'Exception');
    expect(out).toEqual(['2026-12-05 08:09:10.123 ERROR [Exception] GET /y Error: boom\n    at f (x.ts:1:1)']);
  });

  it('drops levels below LOG_LEVEL', () => {
    const { out, logger } = make('warn');
    logger.debug('d', 'C'); logger.log('l', 'C'); logger.warn('w', 'C'); logger.error('e', 'C');
    expect(out.map((l) => l.split(' ')[2])).toEqual(['WARN', 'ERROR']);
  });
});
