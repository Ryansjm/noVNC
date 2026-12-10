/*
 * noVNC: HTML5 VNC client
 * Licensed under MPL 2.0 (see LICENSE.txt)
 *
 * Types text on the remote keyboard, for programs that do not take pasting
 */

import keysyms from "../core/input/keysymdef.js";
import KeyTable from "../core/input/keysym.js";

const MAX_CHARACTERS = 50000;

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// One keysym per character. Returns null for characters that cannot be typed.
function keysymFor(character) {
    if (character === '\n') { return KeyTable.XK_Return; }
    if (character === '\t') { return KeyTable.XK_Tab; }
    const code = character.codePointAt(0);
    if (code < 0x20 || (code >= 0x7f && code < 0xa0)) { return null; }
    return keysyms.lookup(code);
}

export function textToKeysyms(text) {
    // Windows line endings would type every line break twice
    const characters = Array.from(text.replace(/\r\n?/g, '\n'));
    const keys = [];
    let skipped = 0;
    for (const character of characters) {
        const keysym = keysymFor(character);
        if (keysym === null) {
            skipped++;
        } else {
            keys.push(keysym);
        }
    }
    return { keys, skipped };
}

export function initTyping(getRfb) {
    let cancelled = false;

    const status = (text) => { $('noVNC_type_status').textContent = text; };

    function setBusy(busy) {
        $('noVNC_type_button').disabled = busy;
        $('noVNC_type_clipboard').disabled = busy;
        $('noVNC_type_cancel').hidden = !busy;
    }

    async function type(text) {
        const rfb = getRfb();
        if (!rfb || rfb.viewOnly) {
            status("Not connected, or connected as view only.");
            return;
        }
        const { keys, skipped } = textToKeysyms(text);
        if (!keys.length) {
            status("There is nothing to type.");
            return;
        }
        if (keys.length > MAX_CHARACTERS) {
            status("That is too long to type (" + keys.length + " characters, " +
                   "the limit is " + MAX_CHARACTERS + "). Send it with the " +
                   "file panel instead.");
            return;
        }

        // Several characters per timer tick at high speeds, since browsers
        // do not run timers much faster than every 4 ms
        const perSecond = Number($('noVNC_type_speed').value) || 100;
        const perTick = Math.max(1, Math.round(perSecond * 0.005));
        const interval = 1000 * perTick / perSecond;

        setBusy(true);
        cancelled = false;
        let done = 0;
        for (; done < keys.length && !cancelled; done += perTick) {
            // stop if the connection went away or changed
            if (getRfb() !== rfb || rfb.viewOnly) { cancelled = true; break; }
            for (const keysym of keys.slice(done, done + perTick)) {
                rfb.sendKey(keysym, null);
            }
            if (done % 100 < perTick) {
                status("Typing " + Math.min(done + perTick, keys.length) +
                       " of " + keys.length + "…");
            }
            await sleep(interval);
        }
        done = Math.min(done, keys.length);
        setBusy(false);
        let message = cancelled ? "Stopped after " + done + " of " +
            keys.length + " characters." : "Typed " + keys.length + " characters.";
        if (skipped) {
            message += " " + skipped + " control character(s) were skipped.";
        }
        status(message);
    }

    $('noVNC_type_button').addEventListener('click', () => {
        type($('noVNC_type_text').value);
    });
    $('noVNC_type_clipboard').addEventListener('click', async () => {
        try {
            type(await navigator.clipboard.readText());
        } catch (error) {
            status("Your browser did not let me read the clipboard. Paste " +
                   "the text into the box above and use Type this text.");
        }
    });
    $('noVNC_type_cancel').addEventListener('click', () => { cancelled = true; });
}
