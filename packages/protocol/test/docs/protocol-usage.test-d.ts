// The Usage example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import type { Connector, ConnectorStatus, Message } from "@micafox/protocol";

type Handler<T> = (value: T) => void;

export class MemoryConnector implements Connector {
  readonly sent: Message[] = [];
  private readonly messageHandlers = new Set<Handler<Message>>();
  private readonly statusHandlers = new Set<Handler<ConnectorStatus>>();
  private status: ConnectorStatus = "disconnected";
  private closing: Promise<void> | undefined;

  connect(): void {
    if (this.status === "disconnected") {
      this.report("connecting");
      this.report("connected");
    }
  }

  send(message: Message): void {
    if (this.status !== "closed") {
      this.sent.push(message);
    }
  }

  onMessage(handler: Handler<Message>): () => void {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  onStatus(handler: Handler<ConnectorStatus>): () => void {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }

  receive(message: Message): void {
    queueMicrotask(() => {
      emit(this.messageHandlers, message);
    });
  }

  close(): Promise<void> {
    this.closing ??= new Promise((resolve) => {
      queueMicrotask(() => {
        this.status = "closed";
        emit(this.statusHandlers, "closed");
        this.messageHandlers.clear();
        this.statusHandlers.clear();
        resolve();
      });
    });
    return this.closing;
  }

  private report(status: ConnectorStatus): void {
    this.status = status;
    queueMicrotask(() => {
      emit(this.statusHandlers, status);
    });
  }
}

const emit = <T>(handlers: Set<Handler<T>>, value: T): void => {
  for (const handler of [...handlers]) {
    try {
      handler(value);
    } catch {
      // a failing handler must not stop the others
    }
  }
};
