/*
 * noVNC: HTML5 VNC client
 * Licensed under MPL 2.0 (see LICENSE.txt)
 *
 * Playback of raw PCM audio from the QEMU audio extension.
 * Samples are signed 16-bit little-endian, interleaved.
 */

const MAX_BUFFERED = 0.5;   // seconds queued before we drop data
const LEAD_TIME = 0.05;     // seconds of cushion after an underrun

export default class PCMPlayer {
    constructor(sampleRate = 44100, channels = 2) {
        this.sampleRate = sampleRate;
        this.channels = channels;
        this._context = new AudioContext();
        this._nextTime = 0;
        this._rest = new Uint8Array(0);   // partial frame from last chunk
    }

    resume() {
        // Rejects if the browser wants a user gesture first
        this._context.resume().catch(() => {});
    }

    play(bytes) {
        const data = new Uint8Array(this._rest.length + bytes.length);
        data.set(this._rest);
        data.set(bytes, this._rest.length);

        const frameSize = 2 * this.channels;
        const frames = Math.floor(data.length / frameSize);
        this._rest = data.slice(frames * frameSize);

        const now = this._context.currentTime;
        if (frames === 0 || this._context.state !== 'running' ||
            this._nextTime - now > MAX_BUFFERED) {
            return;
        }

        const buffer = this._context.createBuffer(this.channels, frames,
                                                  this.sampleRate);
        const view = new DataView(data.buffer);
        for (let c = 0; c < this.channels; c++) {
            const out = buffer.getChannelData(c);
            for (let i = 0; i < frames; i++) {
                out[i] = view.getInt16(i * frameSize + c * 2, true) / 32768;
            }
        }

        const source = this._context.createBufferSource();
        source.buffer = buffer;
        source.connect(this._context.destination);
        if (this._nextTime < now) {
            this._nextTime = now + LEAD_TIME;
        }
        source.start(this._nextTime);
        this._nextTime += buffer.duration;
    }

    close() {
        this._context.close().catch(() => {});
    }
}
