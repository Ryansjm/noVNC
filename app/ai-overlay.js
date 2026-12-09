const byId = id => document.getElementById(id);
const toggle = byId('noVNC_ai_toggle');
const panel = byId('noVNC_ai_window');
const titlebar = byId('noVNC_ai_titlebar');
const frame = byId('noVNC_ai_frame');
const status = byId('noVNC_ai_status');
const screenshotButton = byId('noVNC_ai_screenshot');

// Anchor by left/top once visible, so resizing from the corner grows the
// window toward the bottom right instead of fighting the right edge.
function anchorPanel() {
    if (panel.style.left) return;
    const rect = panel.getBoundingClientRect();
    panel.style.left = `${rect.left}px`;
    panel.style.top = `${rect.top}px`;
    panel.style.right = 'auto';
}
function openPanel() {
    panel.hidden = false;
    anchorPanel();
    panel.classList.remove('noVNC_ai_minimized');
    toggle.classList.add('noVNC_selected');
    toggle.setAttribute('aria-expanded', 'true');
    toggle.title = 'Hide Open WebUI';
}
function minimizePanel() {
    // Keep the iframe alive so the active conversation is preserved.
    panel.hidden = true;
    toggle.classList.remove('noVNC_selected');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.title = 'Open WebUI';
}
function closePanel() {
    // Closing only hides the browser overlay; it never disconnects VNC or
    // unloads the Open WebUI iframe and its current conversation.
    panel.hidden = true;
    toggle.classList.remove('noVNC_selected');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.title = 'Open WebUI';
}
toggle.addEventListener('click', () => {
    if (panel.hidden) openPanel();
    else minimizePanel();
});
byId('noVNC_ai_minimize').addEventListener('click', minimizePanel);
byId('noVNC_ai_close').addEventListener('click', closePanel);

// Drag the popup by its title bar without intercepting noVNC canvas events.
let drag = null;
titlebar.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) return;
    const rect = panel.getBoundingClientRect();
    drag = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
    titlebar.setPointerCapture(event.pointerId);
});
titlebar.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const left = Math.max(0, Math.min(window.innerWidth - 100, drag.left + event.clientX - drag.x));
    const top = Math.max(0, Math.min(window.innerHeight - 60, drag.top + event.clientY - drag.y));
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.right = 'auto';
});
function endDrag() { drag = null; }
titlebar.addEventListener('pointerup', endDrag);
titlebar.addEventListener('pointercancel', endDrag);

function setStatus(message, error = false) {
    status.textContent = message;
    status.style.color = error ? '#ff9b9b' : '#aaa';
}

async function attachScreenshot(blob) {
    // Open WebUI must be reverse-proxied to the same origin. This lets the
    // browser hand the image to Open WebUI's own upload control without an
    // API token or a server-side screenshot/upload relay.
    const doc = frame.contentDocument;
    if (!doc) throw new Error('Open WebUI is not available on this origin. Check the same-origin Open WebUI route.');
    const inputs = [...doc.querySelectorAll('input[type="file"]')];
    const input = inputs.find(el => !el.disabled && (!el.accept || /image|\*/i.test(el.accept))) || inputs.find(el => !el.disabled);
    if (!input) throw new Error('Open WebUI upload control was not found. Open a chat and try again.');
    const file = new File([blob], `novnc-screenshot-${new Date().toISOString().replace(/[:.]/g, '-')}.png`, { type: 'image/png' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    setStatus('Screenshot handed to the Open WebUI upload control. Check the composer before sending.');
}

screenshotButton.addEventListener('click', async () => {
    screenshotButton.disabled = true;
    setStatus('Capturing the visible noVNC desktop…');
    try {
        if (!window.noVNCAI?.isConnected()) throw new Error('Connect to the VNC desktop first.');
        const blob = await window.noVNCAI.captureViewport();
        await attachScreenshot(blob);
    } catch (error) {
        setStatus(error.message || 'Screenshot upload failed.', true);
    } finally {
        screenshotButton.disabled = false;
    }
});

frame.addEventListener('load', () => setStatus('Open WebUI loaded. Use Take screenshot to attach the visible desktop.'));
frame.addEventListener('error', () => setStatus('Could not load Open WebUI. Check the reverse-proxy configuration.', true));
