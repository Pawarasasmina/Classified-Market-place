import { Injectable } from '@nestjs/common';
import { EventEmitter } from 'node:events';

export type SessionRevocation = { userId: string; sessionId?: string };

@Injectable()
export class SessionEventsService {
  private readonly events = new EventEmitter();

  revoke(event: SessionRevocation) {
    this.events.emit('revoked', event);
  }

  subscribe(listener: (event: SessionRevocation) => void) {
    this.events.on('revoked', listener);
    return () => {
      this.events.off('revoked', listener);
    };
  }
}
