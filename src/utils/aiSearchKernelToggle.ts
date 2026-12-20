export type TsSearchKernel = 'independent';

export const TS_SEARCH_KERNEL_STORAGE_KEY = 'chess:ai-ts-kernel';
const URL_PARAMETER = 'aiKernel';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

/** Keep the existing ?aiKernel=default rollback URL for the legacy TS search. */
export function resolveTsSearchKernel(search: string, storage: StorageLike | null): TsSearchKernel | undefined {
  const requested = new URLSearchParams(search).get(URL_PARAMETER);
  if (requested === 'independent' || requested === 'default') {
    try { storage?.setItem(TS_SEARCH_KERNEL_STORAGE_KEY, requested); } catch { /* URL still applies */ }
    return requested === 'default' ? undefined : 'independent';
  }
  try {
    if (storage?.getItem(TS_SEARCH_KERNEL_STORAGE_KEY) === 'default') return undefined;
  } catch { /* Use the app default when storage is blocked. */ }
  return 'independent';
}
