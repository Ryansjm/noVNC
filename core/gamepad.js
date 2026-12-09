/*
 * noVNC: HTML5 VNC client
 * Licensed under MPL 2.0 (see LICENSE.txt)
 *
 * Reads game controllers with the Gamepad API and reports changes.
 * Only controllers with the browser's "standard" layout are used.
 */

const MAX_SLOTS = 4;      // what the server accepts per client
const DEADZONE = 0.08;    // stick drift below this is reported as centered
const IGNORED = new Set([6, 7]); // triggers: sent as analog values instead

function axisValue(value) {
    if (Math.abs(value) < DEADZONE) { return 0; }
    return Math.max(-32768, Math.min(32767, Math.round(value * 32767)));
}

function triggerValue(button) {
    return button ? Math.max(0, Math.min(255, Math.round(button.value * 255))) : 0;
}

export default class GamepadForwarder {
    constructor() {
        this._slots = new Array(MAX_SLOTS).fill(null); // browser index per slot
        this._sent = new Array(MAX_SLOTS).fill(null);  // last state sent
        this._unsupported = new Set();
        this._frame = 0;
        this._running = false;
        // send(slot, state) returns false if it could not be sent just now
        this.send = () => true;
        this.release = () => {};
        this.onchange = () => {};

        this._poll = this._poll.bind(this);
        this._onDisconnect = this._onDisconnect.bind(this);
        this._onInactive = this._onInactive.bind(this);
        this._onActive = this._onActive.bind(this);
    }

    get count() { return this._slots.filter(s => s !== null).length; }
    get unsupported() { return this._unsupported.size; }

    start() {
        if (this._running) { return; }
        this._running = true;
        window.addEventListener('gamepaddisconnected', this._onDisconnect);
        window.addEventListener('blur', this._onInactive);
        window.addEventListener('focus', this._onActive);
        document.addEventListener('visibilitychange', this._onVisibility = () => {
            if (document.hidden) { this._onInactive(); } else { this._onActive(); }
        });
        this._frame = requestAnimationFrame(this._poll);
    }

    stop() {
        if (!this._running) { return; }
        this._running = false;
        cancelAnimationFrame(this._frame);
        window.removeEventListener('gamepaddisconnected', this._onDisconnect);
        window.removeEventListener('blur', this._onInactive);
        window.removeEventListener('focus', this._onActive);
        document.removeEventListener('visibilitychange', this._onVisibility);
        for (let slot = 0; slot < MAX_SLOTS; slot++) {
            this._free(slot);
        }
        this._unsupported.clear();
    }

    _free(slot) {
        if (this._slots[slot] === null) { return; }
        this._slots[slot] = null;
        this._sent[slot] = null;
        this.release(slot);
        this.onchange();
    }

    _onDisconnect(event) {
        const slot = this._slots.indexOf(event.gamepad.index);
        if (slot >= 0) { this._free(slot); }
        if (this._unsupported.delete(event.gamepad.index)) { this.onchange(); }
    }

    // Nothing is reported while the page is in the background, so make sure
    // that no button stays pressed on the other side
    _onInactive() {
        const neutral = { buttons: 0, axes: [0, 0, 0, 0], triggers: [0, 0] };
        for (let slot = 0; slot < MAX_SLOTS; slot++) {
            if (this._slots[slot] !== null && this.send(slot, neutral)) {
                this._sent[slot] = JSON.stringify(neutral);
            }
        }
    }

    _onActive() {
        this._sent.fill(null);
    }

    _slotFor(pad) {
        let slot = this._slots.indexOf(pad.index);
        if (slot < 0) {
            slot = this._slots.indexOf(null);
            if (slot < 0) { return -1; }
            this._slots[slot] = pad.index;
            this.onchange();
        }
        return slot;
    }

    _state(pad) {
        let buttons = 0;
        for (let i = 0; i < 17 && i < pad.buttons.length; i++) {
            if (!IGNORED.has(i) && pad.buttons[i].pressed) {
                buttons |= 1 << i;
            }
        }
        return {
            buttons: buttons >>> 0,
            axes: [0, 1, 2, 3].map(i => axisValue(pad.axes[i] || 0)),
            triggers: [triggerValue(pad.buttons[6]), triggerValue(pad.buttons[7])],
        };
    }

    _poll() {
        if (!this._running) { return; }
        this._frame = requestAnimationFrame(this._poll);
        if (document.hidden || !document.hasFocus()) { return; }

        const pads = navigator.getGamepads ? navigator.getGamepads() : [];
        const present = new Set();
        for (const pad of pads) {
            if (!pad || !pad.connected) { continue; }
            present.add(pad.index);
            if (pad.mapping !== 'standard') {
                if (!this._unsupported.has(pad.index)) {
                    this._unsupported.add(pad.index);
                    this.onchange();
                }
                continue;
            }
            const slot = this._slotFor(pad);
            if (slot < 0) { continue; }
            const state = this._state(pad);
            const key = JSON.stringify(state);
            if (key !== this._sent[slot] && this.send(slot, state)) {
                this._sent[slot] = key;
            }
        }
        // a controller that vanished without an event
        for (let slot = 0; slot < MAX_SLOTS; slot++) {
            if (this._slots[slot] !== null && !present.has(this._slots[slot])) {
                this._free(slot);
            }
        }
    }
}
