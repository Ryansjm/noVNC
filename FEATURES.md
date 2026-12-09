# Features in the `audio-files-clipboard` branch

| Feature | Needs |
|---|---|
| Audio, with three quality levels (desktop to browser) | QEMU with VNC audio, or x11vnc `novnc-features` with `-novnc_audio` |
| Microphone (browser to desktop), HTTPS or localhost only | x11vnc `novnc-features` with `-novnc_mic` |
| Game controllers (standard layout) as virtual gamepads, Linux servers | x11vnc `novnc-features` with `-novnc_gamepad` and write access to `/dev/uinput` |
| File upload and download | the helper, `utils/file_server.py` |
| Clipboard: any Unicode text and PNG images, using panel buttons | the helper with `--clipboard`, plus `xclip` |
| Automatic text clipboard | any VNC server with clipboard support; see limits below |
| Statistics overlay | lag needs a server with Fence support |
| No more oversized clipboard messages (over 1 MiB are not sent) | nothing |

Automatic clipboard sync is text only, and with x11vnc only Latin-1 characters
survive. Images are **not** synced automatically.

Browsers only allow clipboard access in secure contexts (HTTPS or localhost)
and may ask for permission. If copying is blocked, the panel offers the text in
its box, or a link to save the text or image.

Setup: SETUP.md. Test coverage:
https://github.com/Ryansjm/x11vnc/blob/novnc-features/FEATURES.md#tested
