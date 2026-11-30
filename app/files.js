/*
 * noVNC: HTML5 VNC client
 * Licensed under MPL 2.0 (see LICENSE.txt)
 *
 * File transfer panel, backed by utils/file_server.py
 */

const $ = id => document.getElementById(id);

async function request(path, options = {}) {
    const base = $('noVNC_files_url').value.trim().replace(/\/+$/, '');
    const token = $('noVNC_files_token').value.trim();
    const response = await fetch(base + path, {
        ...options,
        headers: { 'Authorization': 'Bearer ' + token },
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

export function initFiles(defaultUrl) {
    $('noVNC_files_url').value = defaultUrl;
    $('noVNC_files_connect').addEventListener('click', connect);
    $('noVNC_files_upload').addEventListener('change', upload);
}
