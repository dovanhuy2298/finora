import { ArgumentsHost, Catch, HttpException, Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';

const http = new Logger('HTTP');
const exceptions = new Logger('Exception');

/** Path without the query string (a query can carry user data); only metadata is ever logged. */
const pathOf = (req: any): string => String(req.originalUrl ?? req.url ?? '').split('?')[0];

/** One line per request: `GET /path 200 12ms`. An SSE response also logs when it opens and when it closes. */
@Injectable()
export class HttpLoggingMiddleware implements NestMiddleware {
  use(req: any, res: any, next: () => void) {
    const started = Date.now();
    const label = `${req.method} ${pathOf(req)}`;
    let sse = false;

    const writeHead = res.writeHead;
    res.writeHead = function (...args: any[]) {
      // The type is either already set on the response (res.set + flushHeaders) or passed here (Nest @Sse).
      const given = args.find((a) => a && typeof a === 'object' && !Array.isArray(a));
      const type = String(res.getHeader('content-type') ?? given?.['Content-Type'] ?? given?.['content-type'] ?? '');
      if (!sse && type.startsWith('text/event-stream')) {
        sse = true;
        http.log(`SSE open ${label}`);
      }
      return writeHead.apply(this, args);
    };

    res.on('close', () => {
      const ms = Date.now() - started;
      const status: number = res.statusCode;
      const note = res.locals?.logNote ? ` ${res.locals.logNote}` : '';
      const line = `${sse ? 'SSE close ' : ''}${label} ${status} ${ms}ms${note}`;
      if (status >= 500) http.error(line);
      else if (status >= 400) http.warn(line);
      else http.log(line);
    });
    next();
  }
}

/**
 * Same responses as Nest's default filter. Expected 4xx stay a compact warn on the request line (only the exception
 * class name is added, never its message); anything else is logged with its stack.
 */
@Catch()
export class LoggingExceptionFilter extends BaseExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest();
    const res = host.switchToHttp().getResponse();
    if (exception instanceof HttpException && exception.getStatus() < 500) {
      if (res.locals) res.locals.logNote = exception.name;
    } else {
      const err = exception instanceof Error ? exception : new Error(String(exception));
      exceptions.error(`${req.method} ${pathOf(req)} ${err.name}: ${err.message}`, err.stack);
    }
    super.catch(exception, host);
  }
}
