const byId = id => document.getElementById(id);
const toggle = byId('noVNC_ai_toggle');
const panel = byId('noVNC_ai_window');
const titlebar = byId('noVNC_ai_titlebar');
const frame = byId('noVNC_ai_frame');
const status = byId('noVNC_ai_status');
const screenshotButton = byId('noVNC_ai_screenshot');

const opacityInput = byId('noVNC_ai_opacity');
const STORAGE_KEY = 'noVNC_ai_window';
const HOTKEY = 'Alt+Shift+A';

// Size, position and opacity are kept per browser. Storage can be blocked
// or full, so every access is guarded and the window works without it.
function loadLayout() {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
        return saved && typeof saved === 'object' ? saved : {};
    } catch (e) {
        return {};
    }
}
function saveLayout() {
    if (panel.hidden || !panel.style.left) return;
    const rect = panel.getBoundingClientRect();
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
            left: Math.round(rect.left), top: Math.round(rect.top),
            width: Math.round(rect.width), height: Math.round(rect.height),
            opacity: Number(opacityInput.value),
        }));
    } catch (e) {
        // not remembered
    }
}
let saveTimer = null;
function saveLayoutSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveLayout, 300);
}

function setOpacity(percent) {
    const value = Math.max(30, Math.min(100, Number(percent) || 100));
    opacityInput.value = value;
    panel.style.opacity = value / 100;
}
opacityInput.addEventListener('input', () => {
    setOpacity(opacityInput.value);
    saveLayoutSoon();
});

// Keep the title bar reachable, e.g. after the browser window got smaller
function clampToViewport() {
    if (!panel.style.left) return;
    // Fit the whole window on screen, as far as its minimum size allows
    const width = Math.min(panel.offsetWidth, Math.max(340, window.innerWidth));
    const height = Math.min(panel.offsetHeight, Math.max(300, window.innerHeight));
    if (width !== panel.offsetWidth) panel.style.width = `${width}px`;
    if (height !== panel.offsetHeight) panel.style.height = `${height}px`;
    const rect = panel.getBoundingClientRect();
    const left = Math.max(0, Math.min(window.innerWidth - width, rect.left));
    const top = Math.max(0, Math.min(window.innerHeight - height, rect.top));
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
}

// Anchor by left/top once visible, so resizing from the corner grows the
// window toward the bottom right instead of fighting the right edge.
let layoutRestored = false;
function anchorPanel() {
    if (!layoutRestored) {
        layoutRestored = true;
        const saved = loadLayout();
        const number = value => (Number.isFinite(value) ? value : null);
        if (number(saved.width) !== null && number(saved.height) !== null) {
            panel.style.width = `${Math.max(340, Math.min(window.innerWidth, saved.width))}px`;
            panel.style.height = `${Math.max(300, Math.min(window.innerHeight, saved.height))}px`;
        }
        if (number(saved.left) !== null && number(saved.top) !== null) {
            panel.style.left = `${saved.left}px`;
            panel.style.top = `${saved.top}px`;
            panel.style.right = 'auto';
        }
        if (number(saved.opacity) !== null) setOpacity(saved.opacity);
    }
    if (!panel.style.left) {
        const rect = panel.getBoundingClientRect();
        panel.style.left = `${rect.left}px`;
        panel.style.top = `${rect.top}px`;
        panel.style.right = 'auto';
    }
    clampToViewport();
}
window.addEventListener('resize', () => {
    clampToViewport();
    saveLayoutSoon();
});
// Corner resizing is done by the browser, so watch for the result
new ResizeObserver(saveLayoutSoon).observe(panel);

// Hand the keyboard back to the desktop, or at least to the page, so that the
// hotkey and the remote keyboard do not end up in the hidden chat.
function focusDesktop() {
    if (document.activeElement === frame) frame.blur();
    document.querySelector('#noVNC_container canvas')?.focus();
}
function openPanel() {
    panel.hidden = false;
    anchorPanel();
    panel.classList.remove('noVNC_ai_minimized');
    toggle.classList.add('noVNC_selected');
    toggle.setAttribute('aria-expanded', 'true');
    toggle.title = `Hide Open WebUI (${HOTKEY})`;
    hookFrameKeys();
    frame.contentWindow?.focus();
}
function minimizePanel() {
    // Keep the iframe alive so the active conversation is preserved.
    panel.hidden = true;
    toggle.classList.remove('noVNC_selected');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.title = `Open WebUI (${HOTKEY})`;
    focusDesktop();
}
function closePanel() {
    // Closing only hides the browser overlay; it never disconnects VNC or
    // unloads the Open WebUI iframe and its current conversation.
    panel.hidden = true;
    toggle.classList.remove('noVNC_selected');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.title = `Open WebUI (${HOTKEY})`;
    focusDesktop();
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
    if (event.target.closest('button, input')) return;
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
function endDrag() {
    if (drag) saveLayoutSoon();
    drag = null;
}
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

// Alt+Shift+A shows or hides the chat. It is handled before noVNC sees the
// key, so it is not sent to the remote desktop, and it also works while the
// chat itself has the keyboard focus.
function hotkey(event) {
    if (event.code !== 'KeyA' || !event.altKey || !event.shiftKey ||
        event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'keydown' && !event.repeat) toggle.click();
}
window.addEventListener('keydown', hotkey, true);
window.addEventListener('keyup', hotkey, true);
function hookFrameKeys() {
    try {
        frame.contentWindow.addEventListener('keydown', hotkey, true);
        frame.contentWindow.addEventListener('keyup', hotkey, true);
    } catch (e) {
        // a different origin cannot be reached; the toolbar button still works
    }
}
frame.addEventListener('load', hookFrameKeys);
hookFrameKeys();
