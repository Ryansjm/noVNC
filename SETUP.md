# Setup

The full instructions (Docker, sharing a real desktop, systemd, SSH, Wayland)
are kept in one place, so the two repositories cannot drift apart:

https://github.com/Ryansjm/x11vnc/blob/novnc-features/SETUP.md

## Short version

x11vnc from the `novnc-features` branch:

    x11vnc -display :0 -localhost -rfbport 5900 -rfbauth ~/.vnc/passwd \
      -forever -shared \
      -novnc_audio -novnc_files ~/shared -novnc_clipboard

noVNC, from this branch:

    ./utils/novnc_proxy --vnc localhost:5900 --listen localhost:6080

Open http://localhost:6080/vnc.html. In the Files panel, paste the token that
x11vnc printed. The URL is filled in already (port 6081 on the same host name).

For the microphone, add `-novnc_mic` to the x11vnc command, then click the
microphone button in noVNC and select the input `novnc_mic` on the desktop.

For game controllers, add `-novnc_gamepad` (needs write access to
`/dev/uinput`, see the x11vnc SETUP.md), click the gamepad button, then press
a button on the controller.

For video mode, install `ffmpeg` (with libx264 and x11grab, as most
distributions build it), add `-novnc_video` and click the video button.

With another VNC server, run the helper yourself on that machine:

    NOVNC_FILE_TOKEN=... python3 utils/file_server.py --clipboard ~/shared
