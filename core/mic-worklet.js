/*
 * noVNC: HTML5 VNC client
 * Licensed under MPL 2.0 (see LICENSE.txt)
 *
 * Audio worklet turning microphone input into 16 kHz mono signed 16 bit
 * little-endian chunks of 20 ms
 */

/* global AudioWorkletProcessor, registerProcessor, sampleRate */

const TARGET_RATE = 16000;
const CHUNK_SAMPLES = 320;

class MicrophoneProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this._step = sampleRate / TARGET_RATE;
        this._weight = 0;   // input samples collected so far
        this._sum = 0;
        this._chunk = new DataView(new ArrayBuffer(CHUNK_SAMPLES * 2));
        this._length = 0;
    }

    _emit(value) {
        const clamped = Math.max(-1, Math.min(1, value));
        this._chunk.setInt16(this._length * 2, clamped * 32767, true);
        if (++this._length === CHUNK_SAMPLES) {
            const buffer = this._chunk.buffer;
            this.port.postMessage(buffer, [buffer]);
            this._chunk = new DataView(new ArrayBuffer(CHUNK_SAMPLES * 2));
            this._length = 0;
        }
    }

    process(inputs) {
        const input = inputs[0][0];
        if (!input) {
            return true;
        }
        // Resample by averaging, which also limits aliasing
        for (const sample of input) {
            let left = 1;
            while (this._weight + left >= this._step) {
                const used = this._step - this._weight;
                this._emit((this._sum + sample * used) / this._step);
                left -= used;
                this._sum = 0;
                this._weight = 0;
            }
            this._sum += sample * left;
            this._weight += left;
        }
        return true;
    }
}

registerProcessor('novnc-microphone', MicrophoneProcessor);
