/*
 * noVNC: HTML5 VNC client
 * Licensed under MPL 2.0 (see LICENSE.txt)
 *
 * Lets noVNC be installed as an app, and start while offline
 * (it still cannot connect while offline).
 */

import * as Log from '../core/util/logging.js';

// Browsers only allow service workers on HTTPS or localhost
if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('sw.js').catch((error) => {
        Log.Warn("Could not enable the offline cache: " + error.message);
    });
}

// Chromium based browsers offer the installation through this event
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installPrompt = event;
    const item = document.getElementById('noVNC_install_item');
    if (item) { item.hidden = false; }
});
window.addEventListener('appinstalled', () => {
    installPrompt = null;
    const item = document.getElementById('noVNC_install_item');
    if (item) { item.hidden = true; }
});
document.addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('noVNC_install');
    if (button) {
        button.addEventListener('click', async () => {
            if (!installPrompt) { return; }
            installPrompt.prompt();
            await installPrompt.userChoice;
            installPrompt = null;
            document.getElementById('noVNC_install_item').hidden = true;
        });
    }
    // The event may have fired before this point
    if (installPrompt) { document.getElementById('noVNC_install_item').hidden = false; }
});
