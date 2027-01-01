import { useEffect, useState } from 'react';
import { countUsage, createComputerGameCounter, type ComputerGame } from '../utils/usage';

export function useComputerGameCounter(level: string, { round, moves, isFinished }: ComputerGame): void {
  const [note] = useState(() => createComputerGameCounter(countUsage, { moves, isFinished }));
  useEffect(() => note(level, { round, moves, isFinished }), [note, level, round, moves, isFinished]);
}
