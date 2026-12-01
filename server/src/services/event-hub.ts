import type { Response } from 'express';

export interface StreamEvent<T = unknown> {
  id: number;
  type: string;
  data: T;
  createdAt: string;
}

export class EventHub {
  private clients = new Set<Response>();
  private history: StreamEvent[] = [];
  private sequence = 0;
  private heartbeat?: NodeJS.Timeout;

  constructor(private readonly historyLimit = 100) {}

  addClient(response: Response, lastEventId?: string): void {
    response.status(200);
    response.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    response.flushHeaders();
    this.clients.add(response);
    response.write('retry: 3000\n\n');

    const lastId = Number(lastEventId ?? 0);
    if (Number.isSafeInteger(lastId) && lastId > 0) {
      for (const event of this.history) {
        if (event.id > lastId) this.writeEvent(response, event);
      }
    }
    response.write(`event: connected\ndata: ${JSON.stringify({ connected: true, latestEventId: this.sequence })}\n\n`);
    response.on('close', () => this.clients.delete(response));
    this.ensureHeartbeat();
  }

  publish<T>(type: string, data: T): StreamEvent<T> {
    const event: StreamEvent<T> = {
      id: ++this.sequence,
      type,
      data,
      createdAt: new Date().toISOString(),
    };
    this.history.push(event as StreamEvent);
    if (this.history.length > this.historyLimit) this.history.shift();
    for (const client of this.clients) this.writeEvent(client, event);
    return event;
  }

  private writeEvent(response: Response, event: StreamEvent): void {
    try {
      response.write(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);
    } catch {
      this.clients.delete(response);
      response.end();
    }
  }

  private ensureHeartbeat(): void {
    if (this.heartbeat) return;
    this.heartbeat = setInterval(() => {
      for (const client of this.clients) client.write(': keep-alive\n\n');
      if (this.clients.size === 0 && this.heartbeat) {
        clearInterval(this.heartbeat);
        this.heartbeat = undefined;
      }
    }, 20_000);
    this.heartbeat.unref();
  }

  close(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    for (const client of this.clients) client.end();
    this.clients.clear();
  }
}
