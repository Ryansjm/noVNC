# Features in the `audio-files-clipboard` branch

| Feature | Needs |
|---|---|
| Audio, with three quality levels (desktop to browser) | QEMU with VNC audio, or x11vnc `novnc-features` with `-novnc_audio` |
| Microphone (browser to desktop), HTTPS or localhost only | x11vnc `novnc-features` with `-novnc_mic` |
| Game controllers (standard layout) as virtual gamepads, Linux servers | x11vnc `novnc-features` with `-novnc_gamepad` and write access to `/dev/uinput` |
| H.264 video mode (much less bandwidth for video and animation), Chrome/Edge/Safari-class browsers with WebCodecs, HTTPS or localhost | x11vnc `novnc-features` with `-novnc_video`, plus `ffmpeg` with libx264 and x11grab |
| Use the window as an extra monitor: a virtual screen added to the desktop at the size of the noVNC window or a preset | x11vnc `novnc-features` with `-novnc_vmonitor` |
| Monitor switching: view one monitor of a multi-monitor desktop, or all | x11vnc `novnc-features` (no flag needed); RandR monitors or Xinerama |
| File upload and download, including dropping files onto the desktop | the helper, `utils/file_server.py` |
| Paste as typing (sends text as key presses, for apps that block paste) | nothing; any VNC server |
| Installable app (PWA), opens its shell offline | HTTPS or localhost |
| Clipboard: any Unicode text and PNG images, using panel buttons | the helper with `--clipboard`, plus `xclip` |
| Automatic text clipboard | any VNC server with clipboard support; see limits below |
| Statistics overlay | lag needs a server with Fence support |
| No more oversized clipboard messages (over 1 MiB are not sent) | nothing |

Automatic clipboard sync is text only, and with x11vnc only Latin-1 characters
survive. Images are **not** synced automatically.

Browsers only allow clipboard access in secure contexts (HTTPS or localhost)
and may ask for permission. If copying is blocked, the panel offers the text in
its box, or a link to save the text or image.

**Video mode** replaces the normal screen updates with an H.264 stream while
it is on. Mouse, keyboard and cursor shape keep working. It costs the server
constant CPU while on and about one frame of extra delay. It is refused with
`-scale`, `-clip`, `-id`/`-sid`, `-blackout`, `-unixpw` and `-threads`, and
at most 4 clients can use it at once.

**This window as a monitor**: with an x11vnc started with `-novnc_vmonitor`, the Monitors panel offers "Use this window as a monitor": Match window (follows the window size) or a preset size, and Remove. See the x11vnc FEATURES.md for how the monitor is made.

**Monitors**: when the desktop has several monitors, a Monitors button lists them
("All monitors" or one). A single monitor is shown at its own size, or scaled
to fit with "Local scaling", and only that part is requested from the server,
so the others cost no bandwidth. Mouse positions follow. With video mode on, only
that monitor is captured and encoded. It is not offered when x11vnc runs with
`-scale`, `-clip` or `-id`/`-sid`, and it does not combine with "Remote resizing".

**Drag and drop**: drop files on the desktop to upload them. Without a token
entered yet, the Files panel opens and the files upload after "List files".
Folders are skipped; existing names are never overwritten.

**Paste as typing** is in the Files panel: it types up to 50,000 characters
at three speeds, with a Stop button. Control characters are skipped.

**PWA**: the service worker caches only noVNC's own files, updating them in
the background (a change shows up on the second load). It never caches the
connection, the file server, or other apps on the same host.

Setup: SETUP.md. Test coverage:
https://github.com/Ryansjm/x11vnc/blob/novnc-features/FEATURES.md#tested
