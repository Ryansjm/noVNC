/*
 * noVNC: HTML5 VNC client
 * Licensed under MPL 2.0 (see LICENSE.txt)
 *
 * Microphone capture
 */

export default class Microphone {
    constructor() {
        this._stream = null;
        this._context = null;
        this._closed = false;
        this.onchunk = () => {};
        this.onended = () => {};
    }

    // Rejects if there is no microphone or permission is refused
    async start() {
        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error("Microphone access needs HTTPS or localhost");
        }
        // Create this first, while we still have the user gesture
        this._context = new AudioContext();
        try {
            this._stream = await navigator.mediaDevices.getUserMedia({
                audio: { channelCount: 1, echoCancellation: true,
                         noiseSuppression: true, autoGainControl: true },
            });
            // close() may have been called while we waited for permission
            if (this._closed) {
                this._release();
                return;
            }
            await this._context.audioWorklet.addModule(
                new URL('./mic-worklet.js', import.meta.url));
            // or while the worklet was loading
            if (this._closed) {
                this._release();
                return;
            }
            const source = this._context.createMediaStreamSource(this._stream);
            const node = new AudioWorkletNode(this._context,
                                              'novnc-microphone');
            node.port.onmessage = (event) => {
                if (!this._closed) {
                    this.onchunk(new Uint8Array(event.data));
                }
            };
            source.connect(node);
            // The node outputs silence; this keeps it being processed
            node.connect(this._context.destination);
            for (const track of this._stream.getTracks()) {
                track.addEventListener('ended', () => this.onended());
            }
            await this._context.resume();
        } catch (error) {
            this.close();
            throw error;
        }
    }

    _release() {
        // Stopping the tracks turns off the browser's recording indicator
        this._stream?.getTracks().forEach(track => track.stop());
        this._stream = null;
        this._context?.close().catch(() => {});
        this._context = null;
    }

    close() {
        this._closed = true;
        this._release();
    }
}
