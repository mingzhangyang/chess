import type { Env } from '../../worker/src/types';

/** Takes the place of the counting object and lists what it was told to count. */
export function recordUsage(fail?: () => never): { counted: string[]; env: Env } {
  const counted: string[] = [];
  return {
    counted,
    env: {
      USAGE: {
        idFromName: (name: string) => ({ name }),
        get: () => ({
          fetch: async (_url: string, init: { body: string }) => {
            fail?.();
            counted.push(...JSON.parse(init.body));
            return new Response(null, { status: 204 });
          },
        }),
      },
    } as unknown as Env,
  };
}
