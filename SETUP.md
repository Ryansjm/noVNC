# Setup: noVNC + x11vnc file transfer + websockify

## Quick stack (recommended)

Use the docker-compose from the x11vnc fork (or the one below) so everything is wired together.

### Required x11vnc flags for the file panel
Run x11vnc with something like:

```bash
x11vnc -display :0 -forever -shared -rfbport 5900 \
  -httpdir /path/to/noVNC \
  -httpport 5800 \
  # then start the file server separately:
python3 utils/file_server.py --port 8080 --token YOUR_SECRET_TOKEN --root /tmp/vnc-files
```

In the noVNC Files panel:
- File server URL: `http://<host>:8080` (or the internal docker network address)
- Access token: the same `YOUR_SECRET_TOKEN`

### Minimal docker-compose sketch

```yaml
version: "3.8"
services:
  x11vnc:
    image: your-x11vnc-image  # or build from the x11vnc novnc-features branch
    network_mode: host
    environment:
      - DISPLAY=:0
    volumes:
      - /tmp/.X11-unix:/tmp/.X11-unix
      - ./files:/files
    command: >
      x11vnc -display :0 -forever -shared -rfbport 5900
            -httpdir /novnc -httpport 5800

  file-server:
    image: python:3.12-slim
    network_mode: host
    volumes:
      - ./files:/files
      - ./utils/file_server.py:/file_server.py:ro
    command: python3 /file_server.py --port 8080 --token changeme --root /files

  websockify:
    image: novnc/websockify
    network_mode: host
    command: 6080 localhost:5900
```

Point a browser at `http://<host>:6080/vnc.html` (or the httpdir path).
Open the Files panel, set URL + token, hit List files.

## Audio status
The audio button is wired in the UI. Server-side PulseAudio/PipeWire capture + RFB audio encoding is **not** finished in this fork. Treat the button as a placeholder until that lands.

## Clipboard
Text works reasonably. Binary/image clipboard is still unreliable. Contribute patches if you fix it.
