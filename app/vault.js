/*
 * noVNC: HTML5 VNC client
 * Part of the audio-files-clipboard fork.
 * Licensed under MPL 2.0 (see LICENSE.txt)
 *
 * Saved passwords. They are kept in localStorage, encrypted with AES-GCM
 * under a key made from a master passphrase (PBKDF2-SHA256), so nothing
 * readable is left in the browser. The passphrase and the key are never
 * stored; the key lives in memory until the page is closed or lock() is
 * called. The names of the servers (host:port/path) are stored in clear, but
 * are authenticated: an entry cannot be moved to another server.
 */

const VERSION = 1;
const CHECK_TEXT = "novnc-vault-check";

function toB64(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i++) {
        s += String.fromCharCode(bytes[i]);
    }
    return btoa(s);
}

function fromB64(text) {
    const s = atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) {
        out[i] = s.charCodeAt(i);
    }
    return out;
}

export default class Vault {
    // storage: something like localStorage; iterations: PBKDF2 rounds
    constructor(storage, name = "novnc_vault", iterations = 600000) {
        this._storage = storage;
        this._name = name;
        this._iterations = iterations;
        this._key = null;
    }

    static get supported() {
        return typeof window !== "undefined" && !!window.isSecureContext &&
               !!(window.crypto && window.crypto.subtle);
    }

    _read() {
        try {
            const text = this._storage.getItem(this._name);
            if (!text) { return null; }
            const data = JSON.parse(text);
            if (!data || data.v !== VERSION || typeof data.salt !== "string" ||
                !data.check || typeof data.entries !== "object" ||
                data.entries === null) {
                return null;
            }
            return data;
        } catch (e) {
            return null;
        }
    }

    _write(data) {
        this._storage.setItem(this._name, JSON.stringify(data));
    }

    get exists() { return this._read() !== null; }
    get unlocked() { return this._key !== null; }

    async _derive(passphrase, salt, iterations) {
        const material = await crypto.subtle.importKey(
            "raw", new TextEncoder().encode(passphrase), "PBKDF2", false,
            ["deriveKey"]);
        return crypto.subtle.deriveKey(
            { name: "PBKDF2", salt: salt, iterations: iterations, hash: "SHA-256" },
            material, { name: "AES-GCM", length: 256 }, false,
            ["encrypt", "decrypt"]);
    }

    async _seal(key, text, aad) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = await crypto.subtle.encrypt(
            { name: "AES-GCM", iv: iv, additionalData: new TextEncoder().encode(aad) },
            key, new TextEncoder().encode(text));
        return { iv: toB64(iv), ct: toB64(new Uint8Array(ct)) };
    }

    async _open(key, box, aad) {
        const plain = await crypto.subtle.decrypt(
            { name: "AES-GCM", iv: fromB64(box.iv),
              additionalData: new TextEncoder().encode(aad) },
            key, fromB64(box.ct));
        return new TextDecoder().decode(plain);
    }

    // Starts a new, empty vault protected by this passphrase. Existing
    // saved passwords are lost.
    async create(passphrase) {
        if (typeof passphrase !== "string" || passphrase === "") {
            throw new Error("A passphrase is needed");
        }
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const key = await this._derive(passphrase, salt, this._iterations);
        this._write({
            v: VERSION,
            iter: this._iterations,
            salt: toB64(salt),
            check: await this._seal(key, CHECK_TEXT, "check"),
            entries: {},
        });
        this._key = key;
    }

    // true if the passphrase was right
    async unlock(passphrase) {
        const data = this._read();
        if (!data || typeof passphrase !== "string") { return false; }
        try {
            const key = await this._derive(passphrase, fromB64(data.salt),
                                           data.iter || this._iterations);
            if (await this._open(key, data.check, "check") !== CHECK_TEXT) {
                return false;
            }
            this._key = key;
            return true;
        } catch (e) {
            return false;
        }
    }

    lock() { this._key = null; }

    has(id) {
        const data = this._read();
        return !!data && Object.prototype.hasOwnProperty.call(data.entries, id);
    }

    ids() {
        const data = this._read();
        return data ? Object.keys(data.entries) : [];
    }

    async save(id, secret) {
        const data = this._read();
        if (!this._key || !data) { throw new Error("The vault is locked"); }
        data.entries[id] = await this._seal(this._key, secret, "entry:" + id);
        this._write(data);
    }

    // The saved password, or null if there is none or it cannot be read
    async load(id) {
        const data = this._read();
        if (!this._key || !data || !this.has(id)) { return null; }
        try {
            return await this._open(this._key, data.entries[id], "entry:" + id);
        } catch (e) {
            return null;
        }
    }

    forget(id) {
        const data = this._read();
        if (data && Object.prototype.hasOwnProperty.call(data.entries, id)) {
            delete data.entries[id];
            this._write(data);
        }
    }

    // Deletes everything, including the passphrase check
    clear() {
        this._key = null;
        try {
            this._storage.removeItem(this._name);
        } catch (e) {
            // Nothing to remove if storage is not usable
        }
    }
}
