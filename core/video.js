/*
 * noVNC: HTML5 VNC client
 * Licensed under MPL 2.0 (see LICENSE.txt)
 *
 * Plays an H.264 stream (Annex B) with WebCodecs on a canvas that sits on
 * top of the normal screen canvas
 */

import * as Log from './util/logging.js';
import { H264Parser } from './decoders/h264.js';

// Frames waiting for the decoder beyond this are dropped until a key frame
const MAX_DECODE_QUEUE = 6;

export default class VideoOverlay {
    constructor(canvas) {
        this._canvas = canvas;            // the normal screen
        this._parent = canvas.parentNode;
        this._decoder = null;
        this._codec = null;
        this._needKey = true;
        this._count = 0;
        this._closed = false;
        this.frames = 0;                  // decoded and shown
        this.onerror = () => {};

        this._overlay = document.createElement('canvas');
        this._overlay.style.position = 'absolute';
        this._overlay.style.pointerEvents = 'none';
        this._overlay.style.display = 'none';
        this._overlay.style.zIndex = '1';
        this._overlay.setAttribute('aria-hidden', 'true');
        this._parent.appendChild(this._overlay);
        this._ctx = this._overlay.getContext('2d', { alpha: false });

        // Cover exactly what the screen canvas covers, however it is scaled
        // or scrolled
        this._place = this._place.bind(this);
        this._resizeObserver = new ResizeObserver(this._place);
        this._resizeObserver.observe(canvas);
        this._styleObserver = new MutationObserver(this._place);
        this._styleObserver.observe(canvas, { attributes: true,
                                              attributeFilter: ['style'] });
        window.addEventListener('resize', this._place);
        this._place();
    }

    _place() {
        const c = this._canvas;
        const style = this._overlay.style;
        if (getComputedStyle(this._parent).position === 'static') {
            this._parent.style.position = 'relative';
        }
        style.left = c.offsetLeft + 'px';
        style.top = c.offsetTop + 'px';
        style.width = c.offsetWidth + 'px';
        style.height = c.offsetHeight + 'px';
    }

    // The picture is about to change to another part of the screen
    reset() {
        this._needKey = true;
        this._overlay.style.display = 'none';
    }

    _fail(reason) {
        if (this._closed) { return; }
        Log.Warn("Video: " + reason);
        this.onerror(reason);
    }

    _configure(profile, constraint, level) {
        const hex = n => n.toString(16).padStart(2, '0');
        const codec = 'avc1.' + hex(profile) + hex(constraint) + hex(level);
        if (this._decoder && this._codec === codec &&
            this._decoder.state === 'configured') {
            return;
        }
        if (this._decoder && this._decoder.state !== 'closed') {
            this._decoder.close();
        }
        this._decoder = new VideoDecoder({
            output: frame => this._show(frame),
            error: e => this._fail("decoder error: " + e.message),
        });
        this._decoder.configure({ codec: codec, optimizeForLatency: true });
        this._codec = codec;
        this._needKey = true;
    }

    _show(frame) {
        try {
            if (this._closed) { return; }
            const w = frame.displayWidth, h = frame.displayHeight;
            if (this._overlay.width !== w || this._overlay.height !== h) {
                this._overlay.width = w;
                this._overlay.height = h;
            }
            this._ctx.drawImage(frame, 0, 0);
            this._overlay.style.display = 'block';
            this.frames++;
        } finally {
            frame.close();
        }
    }

    // One access unit in Annex B format
    decode(data, key) {
        if (this._closed) { return; }
        // Stream headers come with every key frame
        if (key) {
            const parser = new H264Parser(data);
            try {
                while (parser.parse() !== null) { /* reads the SPS */ }
            } catch (e) {
                this._fail("bad stream: " + e.message);
                return;
            }
            if (parser.profileIdc === null) {
                this._fail("key frame without stream headers");
                return;
            }
            this._configure(parser.profileIdc, parser.constraintSet,
                            parser.levelIdc);
        }
        if (!this._decoder || this._decoder.state !== 'configured') { return; }
        if (this._needKey && !key) { return; }
        if (this._decoder.decodeQueueSize > MAX_DECODE_QUEUE) {
            // This device cannot keep up: skip ahead to the next key frame
            this._needKey = true;
            if (!key) { return; }
        }
        this._needKey = false;
        try {
            this._decoder.decode(new EncodedVideoChunk({
                type: key ? 'key' : 'delta',
                timestamp: this._count++ * 1000,
                data: data,
            }));
        } catch (e) {
            this._fail("decode failed: " + e.message);
        }
    }

    close() {
        this._closed = true;
        this._resizeObserver.disconnect();
        this._styleObserver.disconnect();
        window.removeEventListener('resize', this._place);
        if (this._decoder && this._decoder.state !== 'closed') {
            try { this._decoder.close(); } catch (e) { /* already closed */ }
        }
        this._overlay.remove();
    }
}
