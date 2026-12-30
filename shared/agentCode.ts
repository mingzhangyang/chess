import { isValidRoomId } from './roomId';

const SECRET_PATTERN = /^[A-Za-z0-9]{32}$/;

export function isAgentSecret(value: unknown): value is string {
  return typeof value === 'string' && SECRET_PATTERN.test(value);
}

/** The code an AI agent is given: the room it plays in and the secret for its seat. */
export function formatAgentCode(roomId: string, secret: string): string {
  return `${roomId.trim().toUpperCase()}.${secret}`;
}

export function parseAgentCode(code: unknown): { roomId: string; secret: string } | null {
  if (typeof code !== 'string') {
    return null;
  }
  const [roomId, secret, ...rest] = code.trim().split('.');
  if (rest.length > 0 || !roomId || !isValidRoomId(roomId) || !isAgentSecret(secret)) {
    return null;
  }
  return { roomId: roomId.toUpperCase(), secret };
}
