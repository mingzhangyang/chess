import { useCallback, useEffect, useRef, useState } from 'react';
import { matchQueueId, type MatchFoundPayload } from '../../shared/realtimeProtocol';
import { createRealtimeClient } from '../utils/realtimeClient';

export type SearchStatus = 'connecting' | 'searching' | 'unavailable';

/** Waits for a random opponent for as long as the component using it is shown. */
export function useMatchmaking(timeControl: string, onMatch: (match: MatchFoundPayload) => void) {
  const [status, setStatus] = useState<SearchStatus>('connecting');
  const [attempt, setAttempt] = useState(0);
  const onMatchRef = useRef(onMatch);

  useEffect(() => {
    onMatchRef.current = onMatch;
  }, [onMatch]);

  useEffect(() => {
    const queue = createRealtimeClient(matchQueueId(timeControl));
    setStatus('connecting');
    queue.on('connect', () => setStatus('searching'));
    queue.on('disconnect', () => setStatus('connecting'));
    queue.on('unavailable', () => setStatus('unavailable'));
    queue.on('match-check', () => queue.emit('match-ready'));
    queue.on('match-found', (match) => {
      queue.disconnect();
      onMatchRef.current(match);
    });
    return () => queue.disconnect();
  }, [timeControl, attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  return { status, retry };
}
