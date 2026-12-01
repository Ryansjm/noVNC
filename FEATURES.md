# Enhanced Features (this fork)

This branch adds practical extensions on top of upstream noVNC.

## File Transfer Panel
- New Files button in the control bar.
- Upload / list / download against a simple HTTP file server (see `utils/file_server.py`).
- Requires a companion file server process (token-authenticated).
- Works best when paired with the matching `novnc-file-server` helper from the x11vnc fork.

## Audio
- UI button is present and shows when the server advertises audio support.
- **Still incomplete.** Real RFB / PulseAudio / PipeWire capture + encoding on the server side is not finished.
- Current state: client-side toggle + sounds assets exist. Do not pretend full bidirectional audio works yet.

## Clipboard
- Text clipboard is improved over stock in many cases.
- Binary / image clipboard (PNG etc.) remains flaky on a lot of setups, same as upstream.
- Both-way reliability still needs work, especially under high latency or when the server uses certain encodings.

## Integration with x11vnc fork
See `SETUP.md` for the exact flags and docker-compose example that make the file panel work out of the box with the companion x11vnc branch.
