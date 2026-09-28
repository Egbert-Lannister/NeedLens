import { AsyncLocalStorage } from "node:async_hooks";

const credentialContext = new AsyncLocalStorage<string>();

/** Request/task-scoped owner identity, never a process-global current user. */
export function withCredentialUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  return credentialContext.run(userId, fn);
}

export function credentialUserId(): string | undefined {
  return credentialContext.getStore();
}
