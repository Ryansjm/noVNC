/*
 * noVNC: HTML5 VNC client
 * Licensed under MPL 2.0 (see LICENSE.txt)
 *
 * File and clipboard transfer panel, backed by utils/file_server.py
 */

const $ = id => document.getElementById(id);

async function request(path, options = {}) {
    const base = $('noVNC_files_url').value.trim().replace(/\/+$/, '');
    const token = $('noVNC_files_token').value.trim();
    const response = await fetch(base + path, {
        ...options,
        headers: { 'Authorization': 'Bearer ' + token },
    }).catch(() => {
        // fetch() gives no detail, so list the usual causes
        throw new Error("no answer. Check that the file server is " +
                        "running, the URL is right, and its --origin " +
                        "is " + window.location.origin);
    });
    if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || ("HTTP " + response.status));
    }
    return response;
}

function setStatus(text) {
    $('noVNC_files_status').textContent = text;
}

async function download(name) {
    setStatus("Downloading " + name + "…");
    try {
        const response = await request('/files/' + encodeURIComponent(name));
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        setStatus("Downloaded " + name);
    } catch (error) {
        setStatus("Download failed: " + error.message);
    }
}

async function refresh() {
    const list = $('noVNC_files_list');
    list.replaceChildren();
    const { files } = await (await request('/files')).json();
    for (const file of files) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = file.name + " (" +
            Math.ceil(file.size / 1024) + " KiB)";
        button.addEventListener('click', () => download(file.name));
        const item = document.createElement('li');
        item.append(button);
        list.append(item);
    }
    return files.length;
}

async function connect() {
    setStatus("Loading…");
    try {
        const count = await refresh();
        setStatus(count ? "" : "No files yet");
    } catch (error) {
        setStatus("Could not list files: " + error.message);
    }
}

async function upload() {
    const input = $('noVNC_files_upload');
    const results = [];
    for (const file of Array.from(input.files)) {
        setStatus("Uploading " + file.name + "…");
        try {
            await request('/files/' + encodeURIComponent(file.name),
                          { method: 'PUT', body: file });
            results.push("Uploaded " + file.name);
        } catch (error) {
            results.push(file.name + " failed: " + error.message);
        }
    }
    input.value = '';
    try {
        await refresh();
    } catch (error) {
        results.push("Could not list files: " + error.message);
    }
    setStatus(results.join(". "));
}

async function sendClipboard(kind, body) {
    setStatus("Sending " + kind + "…");
    try {
        await request('/clipboard/' + kind, { method: 'PUT', body });
        setStatus("The remote clipboard now has your " + kind);
    } catch (error) {
        setStatus("Could not send " + kind + ": " + error.message);
    }
}

async function fetchClipboard(kind) {
    const response = await request('/clipboard/' + kind);
    return response.blob();
}

function showResult(blob, kind) {
    const preview = $('noVNC_clip_preview');
    const link = $('noVNC_clip_save');
    if (link.href.startsWith('blob:')) {
        URL.revokeObjectURL(link.href);
    }
    link.href = URL.createObjectURL(blob);
    link.download = kind === 'image' ? "clipboard.png" : "clipboard.txt";
    link.hidden = false;
    preview.hidden = kind !== 'image';
    if (kind === 'image') {
        preview.src = link.href;
    }
}

async function receiveClipboard(kind) {
    setStatus("Getting remote " + kind + "…");
    $('noVNC_clip_save').hidden = true;
    $('noVNC_clip_preview').hidden = true;
    try {
        const type = kind === 'image' ? 'image/png' : 'text/plain';
        const pending = fetchClipboard(kind);
        let copied = false;
        // ClipboardItem takes a promise, which lets us call write()
        // while we still have the user gesture that some browsers need
        if (navigator.clipboard?.write && window.ClipboardItem) {
            try {
                await navigator.clipboard.write([new ClipboardItem({
                    [type]: pending.then(b => new Blob([b], { type })),
                })]);
                copied = true;
            } catch (error) {
                // Not allowed. Offer to save it instead.
            }
        }
        const blob = await pending;
        showResult(blob, kind);
        if (kind === 'text') {
            $('noVNC_clip_text').value = await blob.text();
        }
        setStatus(copied ? "Copied the remote " + kind :
            "Your browser blocked copying. Use the box or link below.");
    } catch (error) {
        setStatus("Could not get " + kind + ": " + error.message);
    }
}

// Pasting works everywhere, without any clipboard permission
function handlePaste(event) {
    const items = Array.from(event.clipboardData.items);
    const image = items.find(i => i.type === 'image/png');
    if (image) {
        event.preventDefault();
        sendClipboard('image', image.getAsFile());
    }
}

export function initFiles(defaultUrl) {
    $('noVNC_files_url').value = defaultUrl;
    $('noVNC_clip_text').addEventListener('paste', handlePaste);
    $('noVNC_clip_send').addEventListener('click', () => {
        sendClipboard('text', $('noVNC_clip_text').value);
    });
    $('noVNC_clip_get_text')
        .addEventListener('click', () => receiveClipboard('text'));
    $('noVNC_clip_get_image')
        .addEventListener('click', () => receiveClipboard('image'));
    $('noVNC_files_connect').addEventListener('click', connect);
    $('noVNC_files_upload').addEventListener('change', upload);
}
