import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';

export type MockTurn =
  | { text: string[] }
  | { toolCall: { name: string; args: Record<string, unknown> } }
  | { status: number };

/** Minimal OpenAI-compatible /v1/chat/completions server (streaming), standing in for a self-deployed model. */
export class MockOpenAiServer {
  requests: any[] = [];
  authHeaders: (string | undefined)[] = [];
  private turns: MockTurn[] = [];
  private server!: Server;
  baseUrl = '';

  script(...turns: MockTurn[]) {
    this.turns = turns;
    this.requests = [];
    this.authHeaders = [];
  }

  async start() {
    this.server = createServer(async (req, res) => {
      const body = await readBody(req);
      if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) {
        res.writeHead(404).end();
        return;
      }
      this.requests.push(JSON.parse(body));
      this.authHeaders.push(req.headers.authorization);
      const turn = this.turns.shift();
      if (!turn) {
        res.writeHead(500).end('no scripted turn');
        return;
      }
      if ('status' in turn) {
        res.writeHead(turn.status, { 'content-type': 'application/json' }).end('{"error":{"message":"boom"}}');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (delta: object, finish: string | null = null) =>
        res.write(`data: ${JSON.stringify({
          id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm',
          choices: [{ index: 0, delta, finish_reason: finish }],
        })}\n\n`);
      send({ role: 'assistant', content: '' });
      if ('text' in turn) {
        for (const t of turn.text) send({ content: t });
        send({}, 'stop');
      } else {
        const json = JSON.stringify(turn.toolCall.args);
        send({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: turn.toolCall.name, arguments: '' } }] });
        send({ tool_calls: [{ index: 0, function: { arguments: json.slice(0, 4) } }] });
        send({ tool_calls: [{ index: 0, function: { arguments: json.slice(4) } }] });
        send({}, 'tool_calls');
      }
      res.write('data: [DONE]\n\n');
      res.end();
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
  }

  stop() {
    this.server.closeAllConnections();
    return new Promise<void>((r) => this.server.close(() => r()));
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data));
  });
}
