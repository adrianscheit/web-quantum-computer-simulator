const STORAGE_KEY = 'program';

const getStorage = (): Storage | undefined => {
    try {
        return typeof localStorage === 'undefined' ? undefined : localStorage;
    } catch {
        return undefined;
    }
};

/** Whether the user opted in to local persistence (a saved program exists). */
export const isPersistenceEnabled = (): boolean => {
    try {
        return getStorage()?.getItem(STORAGE_KEY) !== null && getStorage()?.getItem(STORAGE_KEY) !== undefined;
    } catch {
        return false;
    }
};

export const loadSavedProgram = (): string | undefined => {
    try {
        return getStorage()?.getItem(STORAGE_KEY) ?? undefined;
    } catch {
        return undefined;
    }
};

export const saveProgram = (json: string): void => {
    try {
        getStorage()?.setItem(STORAGE_KEY, json);
    } catch {
        // Storage is optional; ignore quota/security failures.
    }
};

/** Clear persisted program data (revokes consent). */
export const clearSavedProgram = (): void => {
    try {
        getStorage()?.removeItem(STORAGE_KEY);
    } catch {
        // Ignore.
    }
};
