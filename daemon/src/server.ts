import http from 'http';
import type { StateMachine } from './state';

/*
 * HTTP 接收端：hook 通过 POST /state 投递状态。见 docs/40-api/README.md §2。
 */
export interface ServerDeps {
  machine: StateMachine;
  getStatus: () => Record<string, unknown>;
}

export function createServer({ machine, getStatus }: ServerDeps): http.Server {
  return http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      return sendJson(res, 200, { ok: true, ...getStatus() });
    }
    if (req.method === 'POST' && req.url === '/state') {
      let body = '';
      req.on('data', (c) => {
        body += c;
        if (body.length > 64 * 1024) req.destroy(); // 防滥用
      });
      req.on('end', () => {
        let payload: any;
        try {
          payload = JSON.parse(body || '{}');
        } catch {
          return sendJson(res, 400, { ok: false, error: 'invalid json' });
        }
        const accepted = machine.push(payload.state, {
          event: payload.event,
          sessionId: payload.sessionId,
          toolName: payload.toolName,
        });
        if (!accepted) return sendJson(res, 400, { ok: false, error: 'invalid state' });
        return sendJson(res, 200, { ok: true });
      });
      return;
    }
    sendJson(res, 404, { ok: false, error: 'not found' });
  });
}

function sendJson(res: http.ServerResponse, code: number, obj: unknown): void {
  const data = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(data);
}
