import { parseProgramJson, serializeProgram, type ProgramDocument } from './program.ts';

/**
 * Share links store the program in the URL hash (`#p=<base64url>`).
 * Opening a share link only loads the program into the editor; it never runs a simulation,
 * calls a callback, or executes external code.
 */
export const SHARE_HASH_PREFIX = '#p=';

const toBase64Url = (text: string): string => {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/u, '');
};

const fromBase64Url = (value: string): string => {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
};

export const encodeShareHash = (document: ProgramDocument): string =>
    SHARE_HASH_PREFIX + toBase64Url(serializeProgram(document, false));

/** Decode a share hash into a program. Returns undefined for missing/foreign/corrupt hashes. */
export const decodeShareHash = (hash: string): ProgramDocument | undefined => {
    if (!hash.startsWith(SHARE_HASH_PREFIX)) {
        return undefined;
    }
    try {
        return parseProgramJson(fromBase64Url(hash.slice(SHARE_HASH_PREFIX.length)));
    } catch {
        return undefined;
    }
};

export const buildShareUrl = (document: ProgramDocument, baseUrl: string): string =>
    `${baseUrl.split('#')[0]}${encodeShareHash(document)}`;
