import { getBrowserStorage } from './singlePlayerSavedGame';

const PLAYER_NAME_KEY = 'player-name';

/** The name last used to join a room, so an invited friend types it only once. */
export function readPlayerName(): string {
  try {
    return getBrowserStorage()?.getItem(PLAYER_NAME_KEY)?.slice(0, 32) ?? '';
  } catch {
    return '';
  }
}

export function storePlayerName(name: string): void {
  try {
    getBrowserStorage()?.setItem(PLAYER_NAME_KEY, name);
  } catch {
    // Storage can be blocked. The name is then typed again next time.
  }
}
