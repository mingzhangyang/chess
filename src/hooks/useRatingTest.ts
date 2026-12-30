import { useCallback, useRef, useState } from 'react';
import {
  finishRatedGame,
  playRatedGame,
  readRatingTest,
  recordRatedMoves,
  saveRatingTest,
  startRatingTest,
  type RatedScore,
  type RatingTest,
  type SelfLevel,
} from '../utils/ratingTest';
import { getBrowserStorage } from '../utils/singlePlayerSavedGame';

/** The level test of this browser. Every callback is stable, so a game in progress can depend on it. */
export function useRatingTest() {
  const [test, setTest] = useState(() => readRatingTest(getBrowserStorage()));
  const latest = useRef(test);

  const update = useCallback((next: RatingTest | null): boolean => {
    latest.current = next;
    setTest(next);
    return saveRatingTest(getBrowserStorage(), next);
  }, []);
  const change = useCallback((apply: (test: RatingTest) => RatingTest): RatingTest | null => {
    if (latest.current) update(apply(latest.current));
    return latest.current;
  }, [update]);

  return {
    test,
    /** Starts a new test and returns it with its first game. */
    start: useCallback((level: SelfLevel) => {
      update(startRatingTest(level));
      return change(playRatedGame);
    }, [change, update]),
    /** Continues the open game or sets up the next one. */
    play: useCallback(() => change(playRatedGame), [change]),
    recordMoves: useCallback((moves: string[]): boolean =>
      latest.current !== null && update(recordRatedMoves(latest.current, moves)), [update]),
    finish: useCallback((score: RatedScore) => { change((current) => finishRatedGame(current, score)); }, [change]),
    clear: useCallback(() => { update(null); }, [update]),
  };
}
