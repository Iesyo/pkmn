export function readSessionDraft<T>(storage: Pick<Storage, "getItem"> | null, key: string, validate: (value: unknown) => value is T): T | null;
export function writeSessionDraft(storage: Pick<Storage, "setItem"> | null, key: string, value: unknown): boolean;
export function browserSessionStorage(): Storage | null;
