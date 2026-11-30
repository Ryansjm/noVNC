/*
 * noVNC: HTML5 VNC client
 * Licensed under MPL 2.0 (see LICENSE.txt)
 *
 * Overlay showing frame rate, incoming bandwidth and latency
 */

const INTERVAL = 1000;

let timer = null;

export function formatRate(bytesPerSecond) {
    const bits = bytesPerSecond * 8;
    if (bits >= 1e6) {
        return (bits / 1e6).toFixed(1) + " Mbit/s";
    }
    return (bits / 1e3).toFixed(0) + " kbit/s";
}

export function stopStats() {
    clearInterval(timer);
    timer = null;
    document.getElementById('noVNC_stats').classList.remove("noVNC_open");
}

export function startStats(rfb) {
    stopStats();

    const element = document.getElementById('noVNC_stats');
    let last = rfb.stats;
    let lastTime = performance.now();

    element.textContent = "Measuring…";
    element.classList.add("noVNC_open");
    rfb.ping();

    timer = setInterval(() => {
        const stats = rfb.stats;
        const now = performance.now();
        const seconds = (now - lastTime) / 1000;
        const fps = (stats.frames - last.frames) / seconds;
        const rate = (stats.bytesReceived - last.bytesReceived) / seconds;
        const latency = stats.latency === null ?
            "n/a" : Math.round(stats.latency) + " ms";

        element.textContent = "FPS: " + Math.round(fps) + "\n" +
                              "In: " + formatRate(rate) + "\n" +
                              "Lag: " + latency;

        last = stats;
        lastTime = now;
        rfb.ping();
    }, INTERVAL);
}
