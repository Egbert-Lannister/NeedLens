import { AsyncLocalStorage } from "node:async_hooks";
const requests = new AsyncLocalStorage<AbortSignal>();

export function withAdapterSignal<T>(signal: AbortSignal | undefined, operation: () => Promise<T>): Promise<T> {
  return requests.run(signal || AbortSignal.timeout(45_000), operation);
}

export function adapterSignal(local?: AbortSignal | null): AbortSignal {
  const signals = [requests.getStore(), local, AbortSignal.timeout(20_000)].filter((signal): signal is AbortSignal => Boolean(signal));
  return AbortSignal.any(signals);
}

export const adapterFetch: typeof fetch = (url, init) => fetch(url, { ...init, signal: adapterSignal(init?.signal) });
