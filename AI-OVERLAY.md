# Open WebUI overlay for noVNC

This patch adds a browser-side floating Open WebUI window to the supplied
`audio-files-clipboard` noVNC client. It does not install Open WebUI in the
remote desktop and does not change the x11vnc RFB server.

## Layout and behavior

- The AI window is a sibling of `#noVNC_container`, not a child of the remote
  desktop. It floats above the noVNC page, matching the supplied reference:
  dark Open WebUI title bar, chat panel on the right, and the noVNC toolbar
  still visible on the left.
- The launcher is an icon inside the existing left noVNC toolbar; there is no
  extra floating launcher button on the desktop. The chat opens only when that
  toolbar icon is clicked.
- Minimize and close both tuck the overlay away while keeping its iframe alive,
  preserving the active conversation. Neither operation disconnects VNC.
- The toolbar icon remains available while the chat is open and indicates its
  expanded state.
- The screenshot button captures the visible intersection of the actual noVNC
  display canvas and its viewport in the browser. It does not run `xwd`,
  `scrot`, ImageMagick, or another screenshot command on the server.
- The image is passed to Open WebUI's browser upload input as a PNG File. The
  user can review it in the composer and send it in the current chat.
- The RFB session and model inference remain on the server. This feature does
  not send VNC credentials or the RFB socket to Open WebUI.

## Window behavior

- The window remembers its size, position and opacity in this browser
  (`localStorage`). If the browser window gets smaller, it is moved and
  shrunk to stay fully on screen. Without storage it still works, it just
  starts in the default place each time.
- Resize by dragging the bottom-right corner.
- The slider in the title bar sets the opacity, from 30% to 100%, so the
  desktop can be seen through the chat.
- **Alt+Shift+A** shows or hides the chat, also while the chat has the
  keyboard focus. The letter A is not sent to the remote desktop, but Alt and
  Shift are, so a desktop that switches keyboard layout on Alt+Shift may do
  so. The shortcut can be changed in `app/ai-overlay.js` (`hotkey`).

## Network layout

`x11vnc` is an RFB server, not an HTTP reverse proxy. Keep the existing
x11vnc -> websockify arrangement and add nginx as the HTTP entry point:

| Service | Listen address | Purpose |
|---|---|---|
| x11vnc | `127.0.0.1:5900` | Remote desktop RFB server |
| websockify/noVNC | `127.0.0.1:6080` | Existing noVNC files and WebSocket-to-RFB bridge |
| Open WebUI | `127.0.0.1:3000` | Browser UI assets, chat API and backend orchestration |
| nginx | `:8080` | Same-origin routes for noVNC and Open WebUI |

1. Keep starting x11vnc and `utils/novnc_proxy` exactly as in your existing
   `SETUP.md`, with websockify on `127.0.0.1:6080`.
2. Run Open WebUI on the server, bound to `127.0.0.1:3000`. Point its server-
   side model connection at the existing inference backend. The example
   `deploy/open-webui.env.example` shows the Ollama variable; use the actual
   backend URL for your deployment.
3. Install nginx and place `deploy/nginx-openwebui.conf` in its `http` config.
   Validate with `sudo nginx -t`, then reload nginx.
4. Open `http://SERVER:8080/vnc.html` instead of port 6080. The client loads
   Open WebUI from the origin root on the same origin and VNC WebSockets through
   `/websockify`. The noVNC page is served at `/vnc.html`.

If your current websockify command uses a non-default WebSocket path, update
`location /websockify` to match it. Keep port 6080 and 3000 private; expose only
the nginx entry point through your trusted network or tunnel.

## Authentication and safety

The browser-to-Open-WebUI route does not add an API token. Open WebUI can be
configured with `WEBUI_AUTH=false` for a private single-user deployment, but
that removes Open WebUI's login protection. Do not expose that configuration
on the public internet. Keep nginx and the upstream services restricted to
localhost/VPN, or put authentication at the outer access gateway. A model
provider's own server-side credential, if required, belongs only on the server
and is not embedded in noVNC.

## Screenshot upload compatibility

Open WebUI currently does not support a URL subpath such as `/openwebui/`; it expects to own the origin root. The supplied nginx config routes Open WebUI at `/` and preserves noVNC at `/vnc.html` plus its asset paths. See the official FAQ: https://docs.openwebui.com/faq/.

The screenshot bridge uses the Open WebUI page's same-origin image-capable
`input[type=file]` control. Open WebUI frontend releases can change that
internal DOM. If the screenshot button reports that the upload control was
not found, open a chat/composer first or adapt the selector in
`app/ai-overlay.js` to the file input used by your installed Open WebUI build.
The bridge intentionally does not call undocumented Open WebUI upload APIs or
invent a chat identifier. Once attached, the user sends the image in the active
conversation using Open WebUI's normal composer.

## Files changed

- `vnc.html` — overlay markup and stylesheet/script includes.
- `app/ui.js` — read-only browser bridge to connection state and viewport
  canvas capture.
- `app/ai-overlay.js` — popup controls and screenshot attachment.
- `app/styles/ai-overlay.css` — reference-matched dark overlay styling.
- `deploy/nginx-openwebui.conf` — same-origin reverse-proxy routes.
- `deploy/open-webui.env.example` — server-side configuration example.
