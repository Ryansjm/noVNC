/*
 * noVNC: HTML5 VNC client
 * Copyright (C) 2019 The noVNC authors
 * Licensed under MPL 2.0 (see LICENSE.txt)
 *
 * See README.md for usage and integration instructions.
 */

import * as Log from '../core/util/logging.js';
import _, { l10n } from './localization.js';
import { isTouchDevice, isMac, isIOS, isAndroid, isChromeOS, isSafari,
         hasScrollbarGutter, dragThreshold, browserAsyncClipboardSupport,
         supportsWebCodecsH264Decode }
    from '../core/util/browser.js';
import { setCapture, getPointerEvent } from '../core/util/events.js';
import KeyTable from "../core/input/keysym.js";
import keysyms from "../core/input/keysymdef.js";
import Keyboard from "../core/input/keyboard.js";
import RFB from "../core/rfb.js";
import WakeLockManager from './wakelock.js';
import * as WebUtil from "./webutil.js";
import { initFiles } from "./files.js";
import { initTyping } from "./typing.js";
import { startStats, stopStats } from "./stats.js";
import Vault from "./vault.js";

const PAGE_TITLE = "noVNC";

const LINGUAS = ["cs", "de", "el", "es", "fr", "hr", "hu", "it", "ja", "ko", "nl", "pl", "pt_BR", "ru", "sv", "tr", "uk", "zh_CN", "zh_TW"];

const UI = {

    customSettings: {},

    connected: false,
    desktopName: "",

    statusTimeout: null,
    hideKeyboardTimeout: null,
    idleControlbarTimeout: null,
    closeControlbarTimeout: null,

    controlbarGrabbed: false,
    controlbarDrag: false,
    controlbarMouseDownClientX: 0,
    controlbarMouseDownOffsetX: 0,
    controlbarMouseDownClientY: 0,
    controlbarMouseDownOffsetY: 0,

    lastKeyboardinput: null,
    defaultKeyboardinputLen: 100,

    inhibitReconnect: true,
    reconnectCallback: null,
    reconnectPassword: null,

    vault: null,            // saved passwords, see app/vault.js
    serverId: "",
    pendingSave: null,      // {id, password} saved once the login worked
    usedSaved: false,
    savedTried: false,

    wakeLockManager: new WakeLockManager(),

    async start(options={}) {
        UI.customSettings = options.settings || {};
        if (UI.customSettings.defaults === undefined) {
            UI.customSettings.defaults = {};
        }
        if (UI.customSettings.mandatory === undefined) {
            UI.customSettings.mandatory = {};
        }

        // Set up translations
        try {
            await l10n.setup(LINGUAS, "app/locale/");
        } catch (err) {
            Log.Error("Failed to load translations: " + err);
        }

        // Initialize setting storage
        await WebUtil.initSettings();

        // Wait for the page to load
        if (document.readyState !== "interactive" && document.readyState !== "complete") {
            await new Promise((resolve, reject) => {
                document.addEventListener('DOMContentLoaded', resolve);
            });
        }

        UI.initSettings();

        // Translate the DOM
        l10n.translateDOM();

        // We rely on modern APIs which might not be available in an
        // insecure context
        if (!window.isSecureContext) {
            // FIXME: This gets hidden when connecting
            UI.showStatus(_("Running without HTTPS is not recommended, crashes or other issues are likely."), 'error');
        }

        // Try to fetch version number
        try {
            let response = await fetch('./package.json');
            if (!response.ok) {
                throw Error("" + response.status + " " + response.statusText);
            }

            let packageInfo = await response.json();
            Array.from(document.getElementsByClassName('noVNC_version')).forEach(el => el.innerText = packageInfo.version);
        } catch (err) {
            Log.Error("Couldn't fetch package.json: " + err);
            Array.from(document.getElementsByClassName('noVNC_version_wrapper'))
                .concat(Array.from(document.getElementsByClassName('noVNC_version_separator')))
                .forEach(el => el.style.display = 'none');
        }

        // Adapt the interface for touch screen devices
        if (isTouchDevice) {
            // Remove the address bar
            setTimeout(() => window.scrollTo(0, 1), 100);
        }

        // Restore control bar position
        const pos = WebUtil.readSetting('controlbar_pos');
        if (['left', 'right', 'top', 'bottom'].includes(pos)) {
            UI.toggleControlbarSide(pos);
        } else {
            UI.toggleControlbarSide('left');
        }

        UI.initFullscreen();

        // Small, read-only bridge for browser-side integrations. The capture
        // is cropped to the portion of the noVNC canvas actually visible in
        // the viewport; it does not invoke a screenshot utility on the host.
        window.noVNCAI = {
            isConnected: () => !!UI.rfb && UI.connected,
            captureViewport: () => new Promise((resolve, reject) => {
                if (!UI.rfb || !UI.connected) {
                    reject(new Error("The VNC desktop is not connected."));
                    return;
                }
                const source = document.querySelector('#noVNC_container canvas');
                const viewport = document.getElementById('noVNC_container');
                if (!source || !viewport || !source.width || !source.height) {
                    reject(new Error("The noVNC display canvas is not ready."));
                    return;
                }
                const sourceRect = source.getBoundingClientRect();
                const viewRect = viewport.getBoundingClientRect();
                const left = Math.max(sourceRect.left, viewRect.left);
                const top = Math.max(sourceRect.top, viewRect.top);
                const right = Math.min(sourceRect.right, viewRect.right);
                const bottom = Math.min(sourceRect.bottom, viewRect.bottom);
                if (right <= left || bottom <= top) {
                    reject(new Error("The remote desktop is not currently visible."));
                    return;
                }
                const sx = (left - sourceRect.left) * source.width / sourceRect.width;
                const sy = (top - sourceRect.top) * source.height / sourceRect.height;
                const sw = (right - left) * source.width / sourceRect.width;
                const sh = (bottom - top) * source.height / sourceRect.height;
                const output = document.createElement('canvas');
                const scale = Math.min(window.devicePixelRatio || 1, 2);
                output.width = Math.max(1, Math.round((right - left) * scale));
                output.height = Math.max(1, Math.round((bottom - top) * scale));
                const context = output.getContext('2d');
                context.drawImage(source, sx, sy, sw, sh, 0, 0, output.width, output.height);
                output.toBlob(blob => (blob ? resolve(blob) : reject(new Error("Could not encode the desktop screenshot."))), 'image/png');
            })
        };

        // Setup event handlers
        UI.addControlbarHandlers();
        UI.addTouchSpecificHandlers();
        UI.addExtraKeysHandlers();
        UI.addMachineHandlers();
        UI.addConnectionControlHandlers();
        UI.addClipboardHandlers();
        UI.addAudioHandlers();
        UI.addFilesHandlers();
        UI.addMicrophoneHandlers();
        UI.addGamepadHandlers();
        UI.addVideoHandlers();
        UI.addSettingsHandlers();
        document.getElementById("noVNC_status")
            .addEventListener('click', UI.hideStatus);

        // Bootstrap fallback input handler
        UI.keyboardinputReset();

        UI.openControlbar();

        UI.updateVisualState('init');

        document.documentElement.classList.remove("noVNC_loading");

        let autoconnect = UI.getSetting('autoconnect');
        if (autoconnect === 'true' || autoconnect == '1') {
            UI.connect();
        } else {
            // Show the connect panel on first load unless autoconnecting
            UI.openConnectPanel();
        }
    },

    initFullscreen() {
        // Only show the button if fullscreen is properly supported
        // * Safari doesn't support alphanumerical input while in fullscreen
        if (!isSafari() &&
            (document.documentElement.requestFullscreen ||
             document.documentElement.mozRequestFullScreen ||
             document.documentElement.webkitRequestFullscreen ||
             document.body.msRequestFullscreen)) {
            document.getElementById('noVNC_fullscreen_button')
                .classList.remove("noVNC_hidden");
            UI.addFullscreenHandlers();
        }
    },

    initSettings() {
        // Logging selection dropdown
        const llevels = ['error', 'warn', 'info', 'debug'];
        for (let i = 0; i < llevels.length; i += 1) {
            UI.addOption(document.getElementById('noVNC_setting_logging'), llevels[i], llevels[i]);
        }

        // Settings with immediate effects
        UI.initSetting('logging', 'warn');
        UI.updateLogging();

        UI.setupSettingLabels();

        /* Populate the controls if defaults are provided in the URL */
        UI.initSetting('host', '');
        UI.initSetting('port', 0);
        UI.initSetting('encrypt', (window.location.protocol === "https:"));
        UI.initSetting('password');
        UI.initSetting('autoconnect', false);
        UI.initSetting('view_clip', false);
        UI.initSetting('resize', 'off');
        UI.initSetting('quality', 6);
        UI.initSetting('compression', 2);
        UI.initSetting('shared', true);
        UI.initSetting('bell', 'on');
        UI.initSetting('view_only', false);
        UI.initSetting('show_dot', false);
        UI.initSetting('show_stats', false);
        UI.initSetting('audio_quality', '44100x2');
        UI.initSetting('video_quality', '30x4000');
        UI.initSetting('path', 'websockify');
        UI.initSetting('repeaterID', '');
        UI.initSetting('reconnect', false);
        UI.initSetting('reconnect_delay', 5000);
        UI.initSetting('keep_device_awake', false);
    },
    // Adds a link to the label elements on the corresponding input elements
    setupSettingLabels() {
        const labels = document.getElementsByTagName('LABEL');
        for (let i = 0; i < labels.length; i++) {
            const htmlFor = labels[i].htmlFor;
            if (htmlFor != '') {
                const elem = document.getElementById(htmlFor);
                if (elem) elem.label = labels[i];
            } else {
                // If 'for' isn't set, use the first input element child
                const children = labels[i].children;
                for (let j = 0; j < children.length; j++) {
                    if (children[j].form !== undefined) {
                        children[j].label = labels[i];
                        break;
                    }
                }
            }
        }
    },

/* ------^-------
*     /INIT
* ==============
* EVENT HANDLERS
* ------v------*/

    addControlbarHandlers() {
        document.getElementById("noVNC_control_bar")
            .addEventListener('mousemove', UI.activateControlbar);
        document.getElementById("noVNC_control_bar")
            .addEventListener('mouseup', UI.activateControlbar);
        document.getElementById("noVNC_control_bar")
            .addEventListener('mousedown', UI.activateControlbar);
        document.getElementById("noVNC_control_bar")
            .addEventListener('keydown', UI.activateControlbar);

        document.getElementById("noVNC_control_bar")
            .addEventListener('mousedown', UI.keepControlbar);
        document.getElementById("noVNC_control_bar")
            .addEventListener('keydown', UI.keepControlbar);

        document.getElementById("noVNC_view_drag_button")
            .addEventListener('click', UI.toggleViewDrag);

        document.getElementById("noVNC_control_bar_handle")
            .addEventListener('mousedown', UI.controlbarHandleMouseDown);
        document.getElementById("noVNC_control_bar_handle")
            .addEventListener('mouseup', UI.controlbarHandleMouseUp);
        document.getElementById("noVNC_control_bar_handle")
            .addEventListener('mousemove', UI.dragControlbarHandle);
        // resize events aren't available for elements
        window.addEventListener('resize', UI.updateControlbarHandle);

        const exps = document.getElementsByClassName("noVNC_expander");
        for (let i = 0;i < exps.length;i++) {
            exps[i].addEventListener('click', UI.toggleExpander);
        }
    },

    addTouchSpecificHandlers() {
        document.getElementById("noVNC_keyboard_button")
            .addEventListener('click', UI.toggleVirtualKeyboard);

        UI.touchKeyboard = new Keyboard(document.getElementById('noVNC_keyboardinput'));
        UI.touchKeyboard.onkeyevent = UI.keyEvent;
        UI.touchKeyboard.grab();
        document.getElementById("noVNC_keyboardinput")
            .addEventListener('input', UI.keyInput);
        document.getElementById("noVNC_keyboardinput")
            .addEventListener('focus', UI.onfocusVirtualKeyboard);
        document.getElementById("noVNC_keyboardinput")
            .addEventListener('blur', UI.onblurVirtualKeyboard);
        document.getElementById("noVNC_keyboardinput")
            .addEventListener('submit', () => false);

        document.documentElement
            .addEventListener('mousedown', UI.keepVirtualKeyboard, true);

        document.getElementById("noVNC_control_bar")
            .addEventListener('touchstart', UI.activateControlbar);
        document.getElementById("noVNC_control_bar")
            .addEventListener('touchmove', UI.activateControlbar);
        document.getElementById("noVNC_control_bar")
            .addEventListener('touchend', UI.activateControlbar);
        document.getElementById("noVNC_control_bar")
            .addEventListener('input', UI.activateControlbar);

        document.getElementById("noVNC_control_bar")
            .addEventListener('touchstart', UI.keepControlbar);
        document.getElementById("noVNC_control_bar")
            .addEventListener('input', UI.keepControlbar);

        document.getElementById("noVNC_control_bar_handle")
            .addEventListener('touchstart', UI.controlbarHandleMouseDown);
        document.getElementById("noVNC_control_bar_handle")
            .addEventListener('touchend', UI.controlbarHandleMouseUp);
        document.getElementById("noVNC_control_bar_handle")
            .addEventListener('touchmove', UI.dragControlbarHandle);
    },

    addExtraKeysHandlers() {
        document.getElementById("noVNC_toggle_extra_keys_button")
            .addEventListener('click', UI.toggleExtraKeys);
        document.getElementById("noVNC_toggle_ctrl_button")
            .addEventListener('click', UI.toggleCtrl);
        document.getElementById("noVNC_toggle_windows_button")
            .addEventListener('click', UI.toggleWindows);
        document.getElementById("noVNC_toggle_alt_button")
            .addEventListener('click', UI.toggleAlt);
        document.getElementById("noVNC_send_tab_button")
            .addEventListener('click', UI.sendTab);
        document.getElementById("noVNC_send_esc_button")
            .addEventListener('click', UI.sendEsc);
        document.getElementById("noVNC_send_ctrl_alt_del_button")
            .addEventListener('click', UI.sendCtrlAltDel);
    },

    addMachineHandlers() {
        document.getElementById("noVNC_shutdown_button")
            .addEventListener('click', () => UI.rfb.machineShutdown());
        document.getElementById("noVNC_reboot_button")
            .addEventListener('click', () => UI.rfb.machineReboot());
        document.getElementById("noVNC_reset_button")
            .addEventListener('click', () => UI.rfb.machineReset());
        document.getElementById("noVNC_power_button")
            .addEventListener('click', UI.togglePowerPanel);
    },

    addConnectionControlHandlers() {
        try {
            UI.vault = Vault.supported ? new Vault(window.localStorage) : null;
        } catch (e) {
            UI.vault = null;    // storage is not available
        }
        document.getElementById("noVNC_remember")
            .addEventListener('change', () => {
                if (UI.vaultAvailable()) { UI.vaultLayout(); }
            });
        document.getElementById("noVNC_vault_use")
            .addEventListener('click', UI.vaultUseSaved);
        document.getElementById("noVNC_vault_pass")
            .addEventListener('keydown', (e) => {
                const use = document.getElementById("noVNC_vault_use");
                if (e.key === "Enter" && !use.classList.contains("noVNC_hidden")) {
                    e.preventDefault();
                    UI.vaultUseSaved();
                }
            });
        document.getElementById("noVNC_vault_forget")
            .addEventListener('click', UI.vaultForgetServer);
        document.getElementById("noVNC_vault_forget_all")
            .addEventListener('click', UI.vaultForgetAll);
        document.getElementById("noVNC_vault_lock")
            .addEventListener('click', UI.vaultLock);
        document.getElementById("noVNC_disconnect_button")
            .addEventListener('click', UI.disconnect);
        document.getElementById("noVNC_connect_button")
            .addEventListener('click', UI.connect);
        document.getElementById("noVNC_cancel_reconnect_button")
            .addEventListener('click', UI.cancelReconnect);

        document.getElementById("noVNC_approve_server_button")
            .addEventListener('click', UI.approveServer);
        document.getElementById("noVNC_reject_server_button")
            .addEventListener('click', UI.rejectServer);
        document.getElementById("noVNC_credentials_button")
            .addEventListener('click', UI.setCredentials);
    },

    addClipboardHandlers() {
        document.getElementById("noVNC_clipboard_button")
            .addEventListener('click', UI.toggleClipboardPanel);
        document.getElementById("noVNC_clipboard_text")
            .addEventListener('change', UI.clipboardSend);
    },

    addAudioHandlers() {
        document.getElementById("noVNC_audio_button")
            .addEventListener('click', UI.toggleAudio);
    },

    addMicrophoneHandlers() {
        document.getElementById("noVNC_mic_button")
            .addEventListener('click', UI.toggleMicrophone);
    },

    addGamepadHandlers() {
        document.getElementById("noVNC_gamepad_button")
            .addEventListener('click', UI.toggleGamepad);
    },

    addVideoHandlers() {
        document.getElementById("noVNC_video_button")
            .addEventListener('click', UI.toggleVideo);
        UI.addSettingChangeHandler('video_quality');
        UI.addSettingChangeHandler('video_quality', UI.updateVideoQuality);
    },

    addFilesHandlers() {
        document.getElementById("noVNC_monitors_button")
            .addEventListener('click', UI.toggleMonitorsPanel);
        document.getElementById("noVNC_vmon_match")
            .addEventListener('click', UI.vmonMatchWindow);
        document.getElementById("noVNC_vmon_preset")
            .addEventListener('change', UI.vmonPreset);
        document.getElementById("noVNC_vmon_remove")
            .addEventListener('click', UI.vmonRemove);
        window.addEventListener('resize', UI.vmonWindowResized);
        document.getElementById("noVNC_files_button")
            .addEventListener('click', UI.toggleFilesPanel);
        // The helper normally runs next to the noVNC web server
        initFiles("http://" + (window.location.hostname || "localhost") +
                  ":6081", {
            notify: (text, type) => UI.showStatus(text, type || 'normal'),
            openPanel: () => UI.openFilesPanel(),
        });
        initTyping(() => UI.rfb);
    },

    // Add a call to save settings when the element changes,
    // unless the optional parameter changeFunc is used instead.
    addSettingChangeHandler(name, changeFunc) {
        const settingElem = document.getElementById("noVNC_setting_" + name);
        if (changeFunc === undefined) {
            changeFunc = () => UI.saveSetting(name);
        }
        settingElem.addEventListener('change', changeFunc);
    },

    addSettingsHandlers() {
        document.getElementById("noVNC_settings_button")
            .addEventListener('click', UI.toggleSettingsPanel);

        UI.addSettingChangeHandler('encrypt');
        UI.addSettingChangeHandler('resize');
        UI.addSettingChangeHandler('resize', UI.applyResizeMode);
        UI.addSettingChangeHandler('resize', UI.updateViewClip);
        UI.addSettingChangeHandler('quality');
        UI.addSettingChangeHandler('quality', UI.updateQuality);
        UI.addSettingChangeHandler('compression');
        UI.addSettingChangeHandler('compression', UI.updateCompression);
        UI.addSettingChangeHandler('view_clip');
        UI.addSettingChangeHandler('view_clip', UI.updateViewClip);
        UI.addSettingChangeHandler('shared');
        UI.addSettingChangeHandler('view_only');
        UI.addSettingChangeHandler('view_only', UI.updateViewOnly);
        UI.addSettingChangeHandler('show_dot');
        UI.addSettingChangeHandler('show_dot', UI.updateShowDotCursor);
        UI.addSettingChangeHandler('audio_quality');
        UI.addSettingChangeHandler('audio_quality', UI.updateAudioQuality);
        UI.addSettingChangeHandler('show_stats');
        UI.addSettingChangeHandler('show_stats', UI.updateShowStats);
        UI.addSettingChangeHandler('keep_device_awake');
        UI.addSettingChangeHandler('keep_device_awake', UI.updateRequestWakelock);
        UI.addSettingChangeHandler('host');
        UI.addSettingChangeHandler('port');
        UI.addSettingChangeHandler('path');
        UI.addSettingChangeHandler('repeaterID');
        UI.addSettingChangeHandler('logging');
        UI.addSettingChangeHandler('logging', UI.updateLogging);
        UI.addSettingChangeHandler('reconnect');
        UI.addSettingChangeHandler('reconnect_delay');
    },

    addFullscreenHandlers() {
        document.getElementById("noVNC_fullscreen_button")
            .addEventListener('click', UI.toggleFullscreen);

        window.addEventListener('fullscreenchange', UI.updateFullscreenButton);
        window.addEventListener('mozfullscreenchange', UI.updateFullscreenButton);
        window.addEventListener('webkitfullscreenchange', UI.updateFullscreenButton);
        window.addEventListener('msfullscreenchange', UI.updateFullscreenButton);
    },

/* ------^-------
 * /EVENT HANDLERS
 * ==============
 *     VISUAL
 * ------v------*/

    // Disable/enable controls depending on connection state
    updateVisualState(state) {

        document.documentElement.classList.remove("noVNC_connecting");
        document.documentElement.classList.remove("noVNC_connected");
        document.documentElement.classList.remove("noVNC_disconnecting");
        document.documentElement.classList.remove("noVNC_reconnecting");

        const transitionElem = document.getElementById("noVNC_transition_text");
        switch (state) {
            case 'init':
                break;
            case 'connecting':
                transitionElem.textContent = _("Connecting...");
                document.documentElement.classList.add("noVNC_connecting");
                break;
            case 'connected':
                document.documentElement.classList.add("noVNC_connected");
                break;
            case 'disconnecting':
                transitionElem.textContent = _("Disconnecting...");
                document.documentElement.classList.add("noVNC_disconnecting");
                break;
            case 'disconnected':
                break;
            case 'reconnecting':
                transitionElem.textContent = _("Reconnecting...");
                document.documentElement.classList.add("noVNC_reconnecting");
                break;
            default:
                Log.Error("Invalid visual state: " + state);
                UI.showStatus(_("Internal error"), 'error');
                return;
        }

        if (UI.connected) {
            UI.updateViewClip();

            UI.disableSetting('encrypt');
            UI.disableSetting('shared');
            UI.disableSetting('host');
            UI.disableSetting('port');
            UI.disableSetting('path');
            UI.disableSetting('repeaterID');

            // Hide the controlbar after 2 seconds
            UI.closeControlbarTimeout = setTimeout(UI.closeControlbar, 2000);
        } else {
            UI.enableSetting('encrypt');
            UI.enableSetting('shared');
            UI.enableSetting('host');
            UI.enableSetting('port');
            UI.enableSetting('path');
            UI.enableSetting('repeaterID');
            UI.updatePowerButton();
            UI.keepControlbar();
        }

        // State change closes dialogs as they may not be relevant
        // anymore
        UI.closeAllPanels();
        document.getElementById('noVNC_verify_server_dlg')
            .classList.remove('noVNC_open');
        document.getElementById('noVNC_credentials_dlg')
            .classList.remove('noVNC_open');
    },

    showStatus(text, statusType, time) {
        const statusElem = document.getElementById('noVNC_status');

        if (typeof statusType === 'undefined') {
            statusType = 'normal';
        }

        // Don't overwrite more severe visible statuses and never
        // errors. Only shows the first error.
        if (statusElem.classList.contains("noVNC_open")) {
            if (statusElem.classList.contains("noVNC_status_error")) {
                return;
            }
            if (statusElem.classList.contains("noVNC_status_warn") &&
                statusType === 'normal') {
                return;
            }
        }

        clearTimeout(UI.statusTimeout);

        switch (statusType) {
            case 'error':
                statusElem.classList.remove("noVNC_status_warn");
                statusElem.classList.remove("noVNC_status_normal");
                statusElem.classList.add("noVNC_status_error");
                break;
            case 'warning':
            case 'warn':
                statusElem.classList.remove("noVNC_status_error");
                statusElem.classList.remove("noVNC_status_normal");
                statusElem.classList.add("noVNC_status_warn");
                break;
            case 'normal':
            case 'info':
            default:
                statusElem.classList.remove("noVNC_status_error");
                statusElem.classList.remove("noVNC_status_warn");
                statusElem.classList.add("noVNC_status_normal");
                break;
        }

        statusElem.textContent = text;
        statusElem.classList.add("noVNC_open");

        // If no time was specified, show the status for 1.5 seconds
        if (typeof time === 'undefined') {
            time = 1500;
        }

        // Error messages do not timeout
        if (statusType !== 'error') {
            UI.statusTimeout = window.setTimeout(UI.hideStatus, time);
        }
    },

    hideStatus() {
        clearTimeout(UI.statusTimeout);
        document.getElementById('noVNC_status').classList.remove("noVNC_open");
    },

    activateControlbar(event) {
        clearTimeout(UI.idleControlbarTimeout);
        // We manipulate the anchor instead of the actual control
        // bar in order to avoid creating new a stacking group
        document.getElementById('noVNC_control_bar_anchor')
            .classList.remove("noVNC_idle");
        UI.idleControlbarTimeout = window.setTimeout(UI.idleControlbar, 2000);
    },

    idleControlbar() {
        // Don't fade if a child of the control bar has focus
        if (document.getElementById('noVNC_control_bar')
            .contains(document.activeElement) && document.hasFocus()) {
            UI.activateControlbar();
            return;
        }

        document.getElementById('noVNC_control_bar_anchor')
            .classList.add("noVNC_idle");
    },

    keepControlbar() {
        clearTimeout(UI.closeControlbarTimeout);
    },

    openControlbar() {
        document.getElementById('noVNC_control_bar')
            .classList.add("noVNC_open");
    },

    closeControlbar() {
        UI.closeAllPanels();
        document.getElementById('noVNC_control_bar')
            .classList.remove("noVNC_open");
        UI.rfb.focus();
    },

    toggleControlbar() {
        if (document.getElementById('noVNC_control_bar')
            .classList.contains("noVNC_open")) {
            UI.closeControlbar();
        } else {
            UI.openControlbar();
        }
    },

    getControlbarPos() {
        const anchor = document.getElementById('noVNC_control_bar_anchor');
        if (anchor.classList.contains('noVNC_right')) return 'right';
        if (anchor.classList.contains('noVNC_top')) return 'top';
        if (anchor.classList.contains('noVNC_bottom')) return 'bottom';
        return 'left';
    },

    toggleControlbarSide(pos) {
        // Temporarily disable animation, if bar is displayed, to avoid weird
        // movement. The transitionend-event will not fire when display=none.
        const bar = document.getElementById('noVNC_control_bar');
        const barDisplayStyle = window.getComputedStyle(bar).display;
        if (barDisplayStyle !== 'none') {
            bar.style.transitionDuration = '0s';
            bar.addEventListener('transitionend', () => bar.style.transitionDuration = '');
        }

        const anchor = document.getElementById('noVNC_control_bar_anchor');

        anchor.classList.remove('noVNC_right', 'noVNC_top', 'noVNC_bottom');
        if (['right', 'top', 'bottom'].includes(pos)) {
            anchor.classList.add(`noVNC_${pos}`);
        }
        WebUtil.writeSetting('controlbar_pos', pos);

        // Consider this a movement of the handle
        UI.controlbarDrag = true;

        // The user has "followed" hint, let's hide it until the next drag
        UI.showControlbarHint(false, false);
    },

    showControlbarHint(show, animate=true) {
        const getPos = element =>
            ['right', 'top', 'bottom'].find(pos =>
                element.classList.contains(`noVNC_${pos}`)
            ) ?? 'left';

        const anchor = document.getElementById('noVNC_control_bar_anchor');
        const anchorPos = getPos(anchor);

        document.querySelectorAll('.noVNC_control_bar_hint').forEach((hint) => {
            const hintPos = getPos(hint.parentElement);
            const shouldShow = show && (hintPos !== anchorPos);

            hint.classList.toggle('noVNC_active', shouldShow);
            hint.classList.toggle('noVNC_notransition', !animate || !shouldShow);
        });
    },

    dragControlbarHandle(e) {
        if (!UI.controlbarGrabbed) return;

        const ptr = getPointerEvent(e);

        let controlBarPos = UI.getControlbarPos();

        if (ptr.clientX < (window.innerWidth * 0.1) &&
            ptr.clientY > (window.innerHeight * 0.25) &&
            ptr.clientY < (window.innerHeight * 0.75)) {
            if (controlBarPos !== 'left') {
                UI.toggleControlbarSide('left');
                controlBarPos = 'left';
            }

        } else if (ptr.clientX > (window.innerWidth * 0.9) &&
                   ptr.clientY > (window.innerHeight * 0.25) &&
                   ptr.clientY < (window.innerHeight * 0.75)) {
            if (controlBarPos !== 'right') {
                UI.toggleControlbarSide('right');
                controlBarPos = 'right';
            }

        // Slightly increased height thresholds since 10% of the
        // height proved small in practice
        } else if (ptr.clientX > (window.innerWidth * 0.25) &&
                   ptr.clientX < (window.innerWidth * 0.75) &&
                   ptr.clientY < (window.innerHeight * 0.2)) {
            if (controlBarPos !== 'top') {
                UI.toggleControlbarSide('top');
                controlBarPos = 'top';
            }

        } else if (ptr.clientX > (window.innerWidth * 0.25) &&
                   ptr.clientX < (window.innerWidth * 0.75) &&
                   ptr.clientY > (window.innerHeight * 0.8)) {
            if (controlBarPos !== 'bottom') {
                UI.toggleControlbarSide("bottom");
                controlBarPos = 'bottom';
            }
        }

        const isVertical = controlBarPos === 'left' || controlBarPos === 'right';

        if (!UI.controlbarDrag) {
            const dragDistance = isVertical
                ? Math.abs(ptr.clientY - UI.controlbarMouseDownClientY)
                : Math.abs(ptr.clientX - UI.controlbarMouseDownClientX);

            if (dragDistance < dragThreshold) return;

            UI.controlbarDrag = true;
        }

        if (isVertical) {
            const eventY = ptr.clientY - UI.controlbarMouseDownOffsetY;
            UI.moveControlbarHandle(eventY, true);
        } else {
            const eventX = ptr.clientX - UI.controlbarMouseDownOffsetX;
            UI.moveControlbarHandle(eventX, false);
        }

        e.preventDefault();
        e.stopPropagation();
        UI.keepControlbar();
        UI.activateControlbar();
    },

    // Move the handle but don't allow any position outside the bounds
    moveControlbarHandle(viewportRelativeCoord, isVertical) {
        const handle = document.getElementById("noVNC_control_bar_handle");

        const handleSpan = isVertical
            ? handle.getBoundingClientRect().height
            : handle.getBoundingClientRect().width;

        const controlbarBounds = document.getElementById("noVNC_control_bar")
            .getBoundingClientRect();
        const controlbarBoundsStart = isVertical
            ? controlbarBounds.top
            : controlbarBounds.left;
        const controlbarBoundsSpan  = isVertical
            ? controlbarBounds.height
            : controlbarBounds.width;

        const margin = 10;

        // These heights need to be non-zero for the below logic to work
        if (handleSpan === 0 || controlbarBoundsSpan === 0) {
            return;
        }

        let newCoord = viewportRelativeCoord;

        // Check if the coordinates are outside the control bar
        if (newCoord < controlbarBoundsStart + margin) {
            // Force coordinates to be below the start of the control bar
            newCoord = controlbarBoundsStart + margin;

        } else if (newCoord > controlbarBoundsStart +
                   controlbarBoundsSpan - handleSpan - margin) {
            // Force coordinates to be before the end of the control bar
            newCoord = controlbarBoundsStart +
                controlbarBoundsSpan - handleSpan - margin;
        }

        // Corner case: control bar too small for stable position
        if (controlbarBoundsSpan < (handleSpan + margin * 2)) {
            newCoord = controlbarBoundsStart +
                (controlbarBoundsSpan - handleSpan) / 2;
        }

        // The transform needs coordinates that are relative to the parent
        const parentRelativeCoord = newCoord - controlbarBoundsStart;
        if (isVertical) {
            handle.style.transform = "translateY(" + parentRelativeCoord + "px)";
        } else {
            handle.style.transform = "translateX(" + parentRelativeCoord + "px)";
        }
    },

    updateControlbarHandle() {
        // Since the control bar is fixed on the viewport and not the page,
        // the move function expects coordinates relative the the viewport.
        const handle = document.getElementById("noVNC_control_bar_handle");
        const handleBounds = handle.getBoundingClientRect();

        const controlBarPos = UI.getControlbarPos();
        const isVertical = controlBarPos === 'left' || controlBarPos === 'right';

        if (isVertical) {
            UI.moveControlbarHandle(handleBounds.top, true);
        } else {
            UI.moveControlbarHandle(handleBounds.left, false);
        }
    },

    controlbarHandleMouseUp(e) {
        if ((e.type == "mouseup") && (e.button != 0)) return;

        // mouseup and mousedown on the same place toggles the controlbar
        if (UI.controlbarGrabbed && !UI.controlbarDrag) {
            UI.toggleControlbar();
            e.preventDefault();
            e.stopPropagation();
            UI.keepControlbar();
            UI.activateControlbar();
        }
        UI.controlbarGrabbed = false;
        UI.showControlbarHint(false);
    },

    controlbarHandleMouseDown(e) {
        if ((e.type == "mousedown") && (e.button != 0)) return;

        const ptr = getPointerEvent(e);

        const handle = document.getElementById("noVNC_control_bar_handle");
        const bounds = handle.getBoundingClientRect();

        // Touch events have implicit capture
        if (e.type === "mousedown") {
            setCapture(handle);
        }

        UI.controlbarGrabbed = true;
        UI.controlbarDrag = false;

        UI.showControlbarHint(true);

        UI.controlbarMouseDownClientY = ptr.clientY;
        UI.controlbarMouseDownOffsetY = ptr.clientY - bounds.top;
        UI.controlbarMouseDownClientX = ptr.clientX;
        UI.controlbarMouseDownOffsetX = ptr.clientX - bounds.left;
        e.preventDefault();
        e.stopPropagation();
        UI.keepControlbar();
        UI.activateControlbar();
    },

    toggleExpander(e) {
        if (this.classList.contains("noVNC_open")) {
            this.classList.remove("noVNC_open");
        } else {
            this.classList.add("noVNC_open");
        }
    },

/* ------^-------
 *    /VISUAL
 * ==============
 *    SETTINGS
 * ------v------*/

    // Initial page load read/initialization of settings
    initSetting(name, defVal) {
        // Has the user overridden the default value?
        if (name in UI.customSettings.defaults) {
            defVal = UI.customSettings.defaults[name];
        }
        // Check Query string followed by cookie
        let val = WebUtil.getConfigVar(name);
        if (val === null) {
            val = WebUtil.readSetting(name, defVal);
        }
        WebUtil.setSetting(name, val);
        UI.updateSetting(name);
        // Has the user forced a value?
        if (name in UI.customSettings.mandatory) {
            val = UI.customSettings.mandatory[name];
            UI.forceSetting(name, val);
        }
        return val;
    },

    // Set the new value, update and disable form control setting
    forceSetting(name, val) {
        WebUtil.setSetting(name, val);
        UI.updateSetting(name);
        UI.disableSetting(name);
    },

    // Update cookie and form control setting. If value is not set, then
    // updates from control to current cookie setting.
    updateSetting(name) {

        // Update the settings control
        let value = UI.getSetting(name);

        const ctrl = document.getElementById('noVNC_setting_' + name);
        if (ctrl === null) {
            return;
        }

        if (ctrl.type === 'checkbox') {
            ctrl.checked = value;
        } else if (typeof ctrl.options !== 'undefined') {
            for (let i = 0; i < ctrl.options.length; i += 1) {
                if (ctrl.options[i].value === value) {
                    ctrl.selectedIndex = i;
                    break;
                }
            }
        } else {
            ctrl.value = value;
        }
    },

    // Save control setting to cookie
    saveSetting(name) {
        const ctrl = document.getElementById('noVNC_setting_' + name);
        let val;
        if (ctrl.type === 'checkbox') {
            val = ctrl.checked;
        } else if (typeof ctrl.options !== 'undefined') {
            val = ctrl.options[ctrl.selectedIndex].value;
        } else {
            val = ctrl.value;
        }
        WebUtil.writeSetting(name, val);
        //Log.Debug("Setting saved '" + name + "=" + val + "'");
        return val;
    },

    // Read form control compatible setting from cookie
    getSetting(name) {
        const ctrl = document.getElementById('noVNC_setting_' + name);
        let val = WebUtil.readSetting(name);
        if (typeof val !== 'undefined' && val !== null &&
            ctrl !== null && ctrl.type === 'checkbox') {
            if (val.toString().toLowerCase() in {'0': 1, 'no': 1, 'false': 1}) {
                val = false;
            } else {
                val = true;
            }
        }
        return val;
    },

    // These helpers compensate for the lack of parent-selectors and
    // previous-sibling-selectors in CSS which are needed when we want to
    // disable the labels that belong to disabled input elements.
    disableSetting(name) {
        const ctrl = document.getElementById('noVNC_setting_' + name);
        if (ctrl !== null) {
            ctrl.disabled = true;
            if (ctrl.label !== undefined) {
                ctrl.label.classList.add('noVNC_disabled');
            }
        }
    },

    enableSetting(name) {
        const ctrl = document.getElementById('noVNC_setting_' + name);
        if (ctrl !== null) {
            ctrl.disabled = false;
            if (ctrl.label !== undefined) {
                ctrl.label.classList.remove('noVNC_disabled');
            }
        }
    },

/* ------^-------
 *   /SETTINGS
 * ==============
 *    PANELS
 * ------v------*/

    closeAllPanels() {
        UI.closeFilesPanel();
        UI.closeMonitorsPanel();
        UI.closeSettingsPanel();
        UI.closePowerPanel();
        UI.closeClipboardPanel();
        UI.closeExtraKeys();
    },

/* ------^-------
 *   /PANELS
 * ==============
 * SETTINGS (panel)
 * ------v------*/

    openSettingsPanel() {
        UI.closeAllPanels();
        UI.openControlbar();

        // Refresh UI elements from saved cookies
        UI.updateSetting('encrypt');
        UI.updateSetting('view_clip');
        UI.updateSetting('resize');
        UI.updateSetting('quality');
        UI.updateSetting('compression');
        UI.updateSetting('shared');
        UI.updateSetting('view_only');
        UI.updateSetting('path');
        UI.updateSetting('repeaterID');
        UI.updateSetting('logging');
        UI.updateSetting('reconnect');
        UI.updateSetting('reconnect_delay');
        UI.vaultSettingsUpdate();

        document.getElementById('noVNC_settings')
            .classList.add("noVNC_open");
        document.getElementById('noVNC_settings_button')
            .classList.add("noVNC_selected");
    },

    closeSettingsPanel() {
        document.getElementById('noVNC_settings')
            .classList.remove("noVNC_open");
        document.getElementById('noVNC_settings_button')
            .classList.remove("noVNC_selected");
    },

    toggleSettingsPanel() {
        if (document.getElementById('noVNC_settings')
            .classList.contains("noVNC_open")) {
            UI.closeSettingsPanel();
        } else {
            UI.openSettingsPanel();
        }
    },

/* ------^-------
 *   /SETTINGS
 * ==============
 *     POWER
 * ------v------*/

    openPowerPanel() {
        UI.closeAllPanels();
        UI.openControlbar();

        document.getElementById('noVNC_power')
            .classList.add("noVNC_open");
        document.getElementById('noVNC_power_button')
            .classList.add("noVNC_selected");
    },

    closePowerPanel() {
        document.getElementById('noVNC_power')
            .classList.remove("noVNC_open");
        document.getElementById('noVNC_power_button')
            .classList.remove("noVNC_selected");
    },

    togglePowerPanel() {
        if (document.getElementById('noVNC_power')
            .classList.contains("noVNC_open")) {
            UI.closePowerPanel();
        } else {
            UI.openPowerPanel();
        }
    },

    // Disable/enable power button
    updatePowerButton() {
        if (UI.connected &&
            UI.rfb.capabilities.power &&
            !UI.rfb.viewOnly) {
            document.getElementById('noVNC_power_button')
                .classList.remove("noVNC_hidden");
        } else {
            document.getElementById('noVNC_power_button')
                .classList.add("noVNC_hidden");
            // Close power panel if open
            UI.closePowerPanel();
        }
    },

/* ------^-------
 *    /POWER
 * ==============
 *   CLIPBOARD
 * ------v------*/

    setAudioState(on) {
        UI.audioOn = on;
        const button = document.getElementById('noVNC_audio_button');
        button.classList.toggle("noVNC_selected", on);
        button.setAttribute("aria-pressed", String(on));
    },

    toggleAudio() {
        if (UI.audioOn) {
            UI.rfb.disableAudio();
        } else {
            const [rate, channels] =
                String(UI.getSetting('audio_quality')).split('x').map(Number);
            UI.rfb.enableAudio(rate, channels);
        }
        UI.setAudioState(!UI.audioOn);
    },

    setMicrophoneState(on) {
        UI.microphoneOn = on;
        const button = document.getElementById('noVNC_mic_button');
        button.classList.toggle("noVNC_selected", on);
        button.setAttribute("aria-pressed", String(on));
        button.title = on ? _("Microphone (on)") : _("Microphone (off)");
    },

    async toggleMicrophone() {
        const rfb = UI.rfb;
        if (UI.microphoneOn) {
            rfb.disableMicrophone();
            UI.setMicrophoneState(false);
            return;
        }
        UI.setMicrophoneState(true);
        try {
            await rfb.enableMicrophone();
        } catch (error) {
            Log.Warn("Microphone: " + error);
            if (UI.rfb === rfb) {
                UI.setMicrophoneState(false);
                UI.showStatus(_("Could not use the microphone: ") +
                              error.message, 'error');
            }
        }
    },

    microphoneStopped() {
        UI.setMicrophoneState(false);
        UI.showStatus(_("The microphone was turned off"), 'warn');
    },

    updateMicrophoneButton() {
        const available = UI.connected && !!UI.rfb.capabilities.microphone &&
            !UI.rfb.viewOnly;
        document.getElementById('noVNC_mic_button')
            .classList.toggle("noVNC_hidden", !available);
    },

    // "frames per second x kbit/s"
    videoSettings() {
        const [fps, kbps] = String(UI.getSetting('video_quality') || '30x4000')
            .split('x').map(Number);
        return [fps || 30, kbps || 4000];
    },

    setVideoState(on) {
        UI.videoOn = on;
        const button = document.getElementById('noVNC_video_button');
        button.classList.toggle("noVNC_selected", on);
        button.setAttribute("aria-pressed", String(on));
        button.title = on ? _("Video mode (on)") : _("Video mode (off)");
    },

    toggleVideo() {
        if (UI.videoOn) {
            UI.rfb.disableVideo();
            UI.setVideoState(false);
        } else if (UI.rfb.enableVideo(...UI.videoSettings())) {
            UI.setVideoState(true);
        }
    },

    // Changing the quality while on: ask again with the new numbers
    updateVideoQuality() {
        if (UI.videoOn && UI.rfb) {
            UI.rfb.disableVideo();
            UI.setVideoState(UI.rfb.enableVideo(...UI.videoSettings()));
        }
    },

    videoStopped(event) {
        UI.setVideoState(false);
        UI.showStatus(_("Video mode was turned off: ") +
                      (event.detail?.reason || ""), 'warn');
    },

    updateVideoButton() {
        const available = UI.connected && !!UI.rfb.capabilities.video &&
            supportsWebCodecsH264Decode;
        document.getElementById('noVNC_video_button')
            .classList.toggle("noVNC_hidden", !available);
    },

    setGamepadState(on) {
        UI.gamepadOn = on;
        UI.gamepadInfo = { count: 0, unsupported: 0 };
        const button = document.getElementById('noVNC_gamepad_button');
        button.classList.toggle("noVNC_selected", on);
        button.setAttribute("aria-pressed", String(on));
        UI.updateGamepadTitle();
    },

    updateGamepadTitle(event) {
        if (event && event.detail) {
            const previous = UI.gamepadInfo.unsupported;
            UI.gamepadInfo = event.detail;
            if (event.detail.unsupported > previous) {
                UI.showStatus(_("A controller was ignored: only controllers " +
                                "with the standard layout are supported"), 'warn');
            }
        }
        const button = document.getElementById('noVNC_gamepad_button');
        if (!UI.gamepadOn) {
            button.title = _("Game controllers (off)");
        } else if (UI.gamepadInfo.count === 0) {
            button.title = _("Game controllers (on): press a button on your controller");
        } else {
            button.title = _("Game controllers (on): ") + UI.gamepadInfo.count +
                _(" connected");
        }
    },

    toggleGamepad() {
        if (UI.gamepadOn) {
            UI.rfb.disableGamepad();
            UI.setGamepadState(false);
        } else if (UI.rfb.enableGamepad()) {
            UI.setGamepadState(true);
        }
    },

    gamepadStopped() {
        UI.setGamepadState(false);
        UI.showStatus(_("Game controllers were turned off"), 'warn');
    },

    updateGamepadButton() {
        const available = UI.connected && !!UI.rfb.capabilities.gamepad &&
            !UI.rfb.viewOnly;
        document.getElementById('noVNC_gamepad_button')
            .classList.toggle("noVNC_hidden", !available);
    },

    updateAudioButton() {
        const available = UI.connected && !!UI.rfb.capabilities.audio;
        document.getElementById('noVNC_audio_button')
            .classList.toggle("noVNC_hidden", !available);
    },

    // ===== Monitors =====

    openMonitorsPanel() {
        UI.closeAllPanels();
        UI.openControlbar();
        document.getElementById('noVNC_monitors')
            .classList.add("noVNC_open");
        document.getElementById('noVNC_monitors_button')
            .classList.add("noVNC_selected");
        // The layout may have changed since the last time
        if (UI.rfb) { UI.rfb.requestMonitors(); }
    },

    closeMonitorsPanel() {
        document.getElementById('noVNC_monitors')
            .classList.remove("noVNC_open");
        document.getElementById('noVNC_monitors_button')
            .classList.remove("noVNC_selected");
    },

    toggleMonitorsPanel() {
        if (document.getElementById('noVNC_monitors')
            .classList.contains("noVNC_open")) {
            UI.closeMonitorsPanel();
        } else {
            UI.openMonitorsPanel();
        }
    },

    monitorsChanged() {
        const monitors = UI.rfb ? UI.rfb.monitors : [];
        const view = UI.rfb ? UI.rfb.monitorView : null;
        // The selected part is gone when the monitors were rearranged
        const vm = UI.rfb ? UI.rfb.virtualMonitor.rect : null;
        const isVirtual = vm && view && vm.x === view.x && vm.y === view.y &&
                          vm.w === view.w && vm.h === view.h;
        if (view && !isVirtual &&
            !monitors.some(m => m.x === view.x && m.y === view.y &&
                                m.w === view.w && m.h === view.h)) {
            UI.rfb.viewMonitor(null);
        }
        UI.updateMonitorsButton();
        UI.renderMonitors();
    },

    updateMonitorsButton() {
        const monitors = UI.rfb ? UI.rfb.monitors : [];
        const vm = UI.rfb ? UI.rfb.virtualMonitor : null;
        const show = monitors.length >= 2 || (vm && vm.supported);
        document.getElementById('noVNC_monitors_button')
            .classList.toggle("noVNC_hidden", !show);
        if (!show) { UI.closeMonitorsPanel(); }
    },

    // ===== This window as a monitor =====

    vmonMode: null,         // "match", "fixed" or null
    vmonTimer: null,

    // The size of the part of the page that shows the desktop, in device
    // pixels, so that the monitor can be shown without scaling
    vmonWindowSize() {
        const el = document.getElementById('noVNC_container');
        const dpr = window.devicePixelRatio || 1;
        const even = v => Math.max(320, Math.min(7680, Math.round(v) & ~1));
        return [even(el.clientWidth * dpr), even(el.clientHeight * dpr)];
    },

    vmonMatchWindow() {
        if (!UI.rfb) { return; }
        const [w, h] = UI.vmonWindowSize();
        UI.vmonMode = "match";
        UI.vmonStatus(_("Creating monitor") + " " + w + "\u00d7" + h + "\u2026");
        UI.rfb.createVirtualMonitor(w, h);
    },

    vmonPreset(e) {
        const m = /^(\d+)x(\d+)$/.exec(e.target.value);
        e.target.value = "";
        if (!m || !UI.rfb) { return; }
        UI.vmonMode = "fixed";
        UI.vmonStatus(_("Creating monitor") + " " + m[1] + "\u00d7" + m[2] + "\u2026");
        UI.rfb.createVirtualMonitor(parseInt(m[1], 10), parseInt(m[2], 10));
    },

    vmonRemove() {
        UI.vmonMode = null;
        if (UI.rfb) {
            UI.rfb.viewMonitor(null);
            UI.rfb.removeVirtualMonitor();
        }
    },

    // Follow the size of the window while it is used as a monitor
    vmonWindowResized() {
        if (UI.vmonMode !== "match" || !UI.rfb ||
            !UI.rfb.virtualMonitor.active) {
            return;
        }
        clearTimeout(UI.vmonTimer);
        UI.vmonTimer = setTimeout(() => {
            const cur = UI.rfb && UI.rfb.virtualMonitor.rect;
            if (!cur) { return; }
            const [w, h] = UI.vmonWindowSize();
            if (Math.abs(w - cur.w) >= 16 || Math.abs(h - cur.h) >= 16) {
                UI.rfb.createVirtualMonitor(w, h);
            }
        }, 800);
    },

    vmonStatus(text) {
        document.getElementById('noVNC_vmon_status').textContent = text;
    },

    virtualMonitorChanged(e) {
        const vm = e.detail;
        document.getElementById('noVNC_vmon')
            .classList.toggle("noVNC_hidden", !vm.supported);
        document.getElementById('noVNC_vmon_remove')
            .classList.toggle("noVNC_hidden", !vm.active);
        UI.updateMonitorsButton();
        if (vm.error) {
            UI.vmonMode = null;
            UI.vmonStatus(vm.text);
        } else if (vm.active && vm.rect) {
            UI.vmonStatus(vm.rect.w + "\u00d7" + vm.rect.h + " \u2014 " + vm.text);
        } else if (vm.busy) {
            UI.vmonStatus(_("Another viewer is using the virtual monitor."));
        } else {
            UI.vmonStatus("");
        }
    },

    renderMonitors() {
        const list = document.getElementById('noVNC_monitors_list');
        const monitors = UI.rfb ? UI.rfb.monitors : [];
        const view = UI.rfb ? UI.rfb.monitorView : null;
        list.textContent = '';
        const add = (label, rect) => {
            const item = document.createElement('li');
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = label;
            const same = rect === null ? view === null :
                view !== null && view.x === rect.x && view.y === rect.y &&
                view.w === rect.w && view.h === rect.h;
            button.setAttribute('aria-pressed', same ? 'true' : 'false');
            button.addEventListener('click', () => {
                if (UI.rfb) { UI.rfb.viewMonitor(rect); }
            });
            item.appendChild(button);
            list.appendChild(item);
        };
        add(_("All monitors"), null);
        monitors.forEach((m, i) => {
            add((m.name || (_("Monitor") + " " + (i + 1))) +
                " (" + m.w + "\u00d7" + m.h + ")", m);
        });
    },

    openFilesPanel() {
        UI.closeAllPanels();
        UI.openControlbar();
        document.getElementById('noVNC_files')
            .classList.add("noVNC_open");
        document.getElementById('noVNC_files_button')
            .classList.add("noVNC_selected");
    },

    closeFilesPanel() {
        document.getElementById('noVNC_files')
            .classList.remove("noVNC_open");
        document.getElementById('noVNC_files_button')
            .classList.remove("noVNC_selected");
    },

    toggleFilesPanel() {
        if (document.getElementById('noVNC_files')
            .classList.contains("noVNC_open")) {
            UI.closeFilesPanel();
        } else {
            UI.openFilesPanel();
        }
    },

    clipboardTooLarge() {
        UI.showStatus(_("Clipboard text is too large to send"), 'warn', 5000);
    },

    openClipboardPanel() {
        UI.closeAllPanels();
        UI.openControlbar();

        document.getElementById('noVNC_clipboard')
            .classList.add("noVNC_open");
        document.getElementById('noVNC_clipboard_button')
            .classList.add("noVNC_selected");
    },

    closeClipboardPanel() {
        document.getElementById('noVNC_clipboard')
            .classList.remove("noVNC_open");
        document.getElementById('noVNC_clipboard_button')
            .classList.remove("noVNC_selected");
    },

    toggleClipboardPanel() {
        if (document.getElementById('noVNC_clipboard')
            .classList.contains("noVNC_open")) {
            UI.closeClipboardPanel();
        } else {
            UI.openClipboardPanel();
        }
    },

    clipboardReceive(e) {
        Log.Debug(">> UI.clipboardReceive: " + e.detail.text.substr(0, 40) + "...");
        document.getElementById('noVNC_clipboard_text').value = e.detail.text;
        Log.Debug("<< UI.clipboardReceive");
    },

    clipboardSend() {
        const text = document.getElementById('noVNC_clipboard_text').value;
        Log.Debug(">> UI.clipboardSend: " + text.substr(0, 40) + "...");
        UI.rfb.clipboardPasteFrom(text);
        Log.Debug("<< UI.clipboardSend");
    },

/* ------^-------
 *  /CLIPBOARD
 * ==============
 *  CONNECTION
 * ------v------*/

    openConnectPanel() {
        document.getElementById('noVNC_connect_dlg')
            .classList.add("noVNC_open");
    },

    closeConnectPanel() {
        document.getElementById('noVNC_connect_dlg')
            .classList.remove("noVNC_open");
    },

    connect(event, password) {

        // Ignore when rfb already exists
        if (typeof UI.rfb !== 'undefined') {
            return;
        }

        const host = UI.getSetting('host');
        const port = UI.getSetting('port');
        const path = UI.getSetting('path');

        UI.serverId = UI.currentServerId();
        UI.savedTried = false;
        UI.usedSaved = false;

        if (typeof password === 'undefined') {
            password = UI.getSetting('password');
            UI.reconnectPassword = password;
        }

        if (password === null) {
            password = undefined;
        }

        UI.hideStatus();

        UI.closeConnectPanel();

        UI.updateVisualState('connecting');

        let url;

        if (host) {
            url = new URL("https://" + host);

            url.protocol = UI.getSetting('encrypt') ? 'wss:' : 'ws:';
            if (port) {
                url.port = port;
            }

            // "./" is needed to force URL() to interpret the path-variable as
            // a path and not as an URL. This is relevant if for example path
            // starts with more than one "/", in which case it would be
            // interpreted as a host name instead.
            url = new URL("./" + path, url);
        } else {
            // Current (May 2024) browsers support relative WebSocket
            // URLs natively, but we need to support older browsers for
            // some time.
            url = new URL(path, location.href);
            url.protocol = (window.location.protocol === "https:") ? 'wss:' : 'ws:';
        }

        if (UI.getSetting('keep_device_awake')) {
            UI.wakeLockManager.acquire();
        }

        try {
            UI.rfb = new RFB(document.getElementById('noVNC_container'),
                             url.href,
                             { shared: UI.getSetting('shared'),
                               repeaterID: UI.getSetting('repeaterID'),
                               credentials: { password: password } });
        } catch (exc) {
            Log.Error("Failed to connect to server: " + exc);
            UI.updateVisualState('disconnected');
            UI.showStatus(_("Failed to connect to server: ") + exc, 'error');
            return;
        }

        UI.rfb.addEventListener("connect", UI.connectFinished);
        UI.rfb.addEventListener("disconnect", UI.disconnectFinished);
        UI.rfb.addEventListener("serververification", UI.serverVerify);
        UI.rfb.addEventListener("credentialsrequired", UI.credentials);
        UI.rfb.addEventListener("securityfailure", UI.securityFailed);
        UI.rfb.addEventListener("clippingviewport", UI.updateViewDrag);
        UI.rfb.addEventListener("capabilities", UI.updatePowerButton);
        UI.rfb.addEventListener("capabilities", UI.updateAudioButton);
        UI.rfb.addEventListener("clipboardtoolarge", UI.clipboardTooLarge);
        UI.setAudioState(false);
        UI.rfb.addEventListener("capabilities", UI.updateMicrophoneButton);
        UI.rfb.addEventListener("microphonestopped", UI.microphoneStopped);
        UI.setMicrophoneState(false);
        UI.rfb.addEventListener("capabilities", UI.updateGamepadButton);
        UI.rfb.addEventListener("gamepadchange", UI.updateGamepadTitle);
        UI.rfb.addEventListener("gamepadstopped", UI.gamepadStopped);
        UI.setGamepadState(false);
        UI.rfb.addEventListener("capabilities", UI.updateVideoButton);
        UI.rfb.addEventListener("monitors", UI.monitorsChanged);
        UI.rfb.addEventListener("monitorview", UI.renderMonitors);
        UI.rfb.addEventListener("virtualmonitor", UI.virtualMonitorChanged);
        UI.vmonMode = null;
        UI.vmonStatus("");
        document.getElementById('noVNC_vmon').classList.add("noVNC_hidden");
        document.getElementById('noVNC_vmon_remove').classList.add("noVNC_hidden");
        document.getElementById('noVNC_monitors_button')
            .classList.add("noVNC_hidden");
        UI.closeMonitorsPanel();
        UI.renderMonitors();
        UI.rfb.addEventListener("videostopped", UI.videoStopped);
        UI.setVideoState(false);
        UI.rfb.addEventListener("clipboard", UI.clipboardReceive);
        UI.rfb.addEventListener("bell", UI.bell);
        UI.rfb.addEventListener("desktopname", UI.updateDesktopName);
        UI.rfb.clipViewport = UI.getSetting('view_clip');
        UI.rfb.scaleViewport = UI.getSetting('resize') === 'scale';
        UI.rfb.resizeSession = UI.getSetting('resize') === 'remote';
        UI.rfb.qualityLevel = parseInt(UI.getSetting('quality'));
        UI.rfb.compressionLevel = parseInt(UI.getSetting('compression'));
        UI.rfb.showDotCursor = UI.getSetting('show_dot');

        UI.updateViewOnly(); // requires UI.rfb
        UI.updateClipboard();
    },

    disconnect() {
        UI.rfb.disconnect();

        UI.connected = false;

        // Disable automatic reconnecting
        UI.inhibitReconnect = true;

        UI.updateVisualState('disconnecting');

        // Don't display the connection settings until we're actually disconnected
    },

    reconnect() {
        UI.reconnectCallback = null;

        // if reconnect has been disabled in the meantime, do nothing.
        if (UI.inhibitReconnect) {
            return;
        }

        UI.connect(null, UI.reconnectPassword);
    },

    cancelReconnect() {
        if (UI.reconnectCallback !== null) {
            clearTimeout(UI.reconnectCallback);
            UI.reconnectCallback = null;
        }

        UI.updateVisualState('disconnected');

        UI.openControlbar();
        UI.openConnectPanel();
    },

    connectFinished(e) {
        UI.connected = true;
        UI.updateShowStats();
        UI.inhibitReconnect = false;

        let msg;
        if (UI.getSetting('encrypt')) {
            msg = _("Connected (encrypted) to ") + UI.desktopName;
        } else {
            msg = _("Connected (unencrypted) to ") + UI.desktopName;
        }
        UI.showStatus(msg);
        UI.updateVisualState('connected');
        UI.usedSaved = false;
        UI.vaultSavePending();

        UI.updateBeforeUnload();

        // Do this last because it can only be used on rendered elements
        UI.rfb.focus();
    },

    disconnectFinished(e) {
        const wasConnected = UI.connected;

        // This variable is ideally set when disconnection starts, but
        // when the disconnection isn't clean or if it is initiated by
        // the server, we need to do it here as well since
        // UI.disconnect() won't be used in those cases.
        UI.connected = false;

        UI.rfb = undefined;
        stopStats();
        UI.wakeLockManager.release();

        if (!e.detail.clean) {
            UI.updateVisualState('disconnected');
            if (wasConnected) {
                UI.showStatus(_("Something went wrong, connection is closed"),
                              'error');
            } else {
                UI.showStatus(_("Failed to connect to server"), 'error');
            }
        }
        // If reconnecting is allowed process it now
        if (UI.getSetting('reconnect', false) === true && !UI.inhibitReconnect) {
            UI.updateVisualState('reconnecting');

            const delay = parseInt(UI.getSetting('reconnect_delay'));
            UI.reconnectCallback = setTimeout(UI.reconnect, delay);
            return;
        } else {
            UI.updateVisualState('disconnected');
            UI.showStatus(_("Disconnected"), 'normal');
        }

        UI.updateBeforeUnload();

        document.title = PAGE_TITLE;

        UI.openControlbar();
        UI.openConnectPanel();
    },

    securityFailed(e) {
        let msg;
        // On security failures we might get a string with a reason
        // directly from the server. Note that we can't control if
        // this string is translated or not.
        if ('reason' in e.detail) {
            msg = _("New connection has been rejected with reason: ") +
                e.detail.reason;
        } else {
            msg = _("New connection has been rejected");
        }
        UI.showStatus(msg, 'error');
        UI.pendingSave = null;
        if (UI.usedSaved && UI.vaultAvailable()) {
            // The saved password does not work any more
            UI.vault.forget(UI.serverId);
            UI.usedSaved = false;
            UI.showStatus(msg + " " + _("(the saved password was removed)"), 'error');
        }
    },

    handleBeforeUnload(e) {
        // Trigger a "Leave site?" warning prompt before closing the
        // page. Modern browsers (Oct 2025) accept either (or both)
        // preventDefault() or a nonempty returnValue, though the latter is
        // considered legacy. The custom string is ignored by modern browsers,
        // which display a native message, but older browsers will show it.
        e.preventDefault();
        e.returnValue = _("Are you sure you want to disconnect the session?");
    },

    updateBeforeUnload() {
        // Remove first to avoid adding duplicates
        window.removeEventListener("beforeunload", UI.handleBeforeUnload);
        if (!UI.rfb?.viewOnly && UI.connected) {
            window.addEventListener("beforeunload", UI.handleBeforeUnload);
        }
    },

/* ------^-------
 *  /CONNECTION
 * ==============
 * SERVER VERIFY
 * ------v------*/

    async serverVerify(e) {
        const type = e.detail.type;
        if (type === 'RSA') {
            const publickey = e.detail.publickey;
            let fingerprint = await window.crypto.subtle.digest("SHA-1", publickey);
            // The same fingerprint format as RealVNC
            fingerprint = Array.from(new Uint8Array(fingerprint).slice(0, 8)).map(
                x => x.toString(16).padStart(2, '0')).join('-');
            document.getElementById('noVNC_verify_server_dlg').classList.add('noVNC_open');
            document.getElementById('noVNC_fingerprint').innerHTML = fingerprint;
        }
    },

    approveServer(e) {
        e.preventDefault();
        document.getElementById('noVNC_verify_server_dlg').classList.remove('noVNC_open');
        UI.rfb.approveServer();
    },

    rejectServer(e) {
        e.preventDefault();
        document.getElementById('noVNC_verify_server_dlg').classList.remove('noVNC_open');
        UI.disconnect();
    },

/* ------^-------
 * /SERVER VERIFY
 * ==============
 *   PASSWORD
 * ------v------*/

    credentials(e) {
        // FIXME: handle more types

        document.getElementById("noVNC_username_block").classList.remove("noVNC_hidden");
        document.getElementById("noVNC_password_block").classList.remove("noVNC_hidden");

        let inputFocus = "none";
        if (e.detail.types.indexOf("username") === -1) {
            document.getElementById("noVNC_username_block").classList.add("noVNC_hidden");
        } else if (document.getElementById("noVNC_username_input").value === "") {
            inputFocus = "noVNC_username_input";
        }
        if (e.detail.types.indexOf("password") === -1) {
            document.getElementById("noVNC_password_block").classList.add("noVNC_hidden");
        } else if (inputFocus === "none") {
            inputFocus = "noVNC_password_input";
        }
        document.getElementById('noVNC_credentials_dlg')
            .classList.add('noVNC_open');

        setTimeout(() => document
            .getElementById(inputFocus).focus(), 100);

        Log.Warn("Server asked for credentials");
        UI.showStatus(_("Credentials are required"), "warning");
        UI.vaultPrepare(e.detail.types.indexOf("password") !== -1);
    },

    async setCredentials(e) {
        // Prevent actually submitting the form
        e.preventDefault();

        const inputElemUsername = document.getElementById('noVNC_username_input');
        const username = inputElemUsername.value;

        const inputElemPassword = document.getElementById('noVNC_password_input');
        const password = inputElemPassword.value;

        if (UI.vaultWanted() && password !== "") {
            if (!await UI.vaultUnlockForSave()) {
                return;     // the reason is shown in the dialog
            }
            UI.pendingSave = { id: UI.serverId, password: password };
        } else {
            UI.pendingSave = null;
        }

        // Clear the input after reading the password
        inputElemPassword.value = "";

        UI.rfb.sendCredentials({ username: username, password: password });
        UI.reconnectPassword = password;
        UI.vaultClearFields();
        UI.hideStatus();
        document.getElementById('noVNC_credentials_dlg')
            .classList.remove('noVNC_open');
    },

    // ----- saved passwords -----

    currentServerId() {
        const host = UI.getSetting('host') || window.location.hostname;
        const port = UI.getSetting('port') || window.location.port;
        const path = UI.getSetting('path');
        return host + ":" + port + "/" + path;
    },

    vaultAvailable() {
        return UI.vault !== null && Vault.supported;
    },

    vaultWanted() {
        return UI.vaultAvailable() &&
            !document.getElementById('noVNC_vault_block')
                .classList.contains('noVNC_hidden') &&
            document.getElementById('noVNC_remember').checked;
    },

    vaultMsg(text) {
        document.getElementById('noVNC_vault_msg').textContent = text;
    },

    vaultClearFields() {
        document.getElementById('noVNC_vault_pass').value = "";
        document.getElementById('noVNC_vault_pass2').value = "";
        UI.vaultMsg("");
    },

    // Shows or hides the pieces of the dialog that are needed
    vaultLayout() {
        const v = UI.vault;
        const show = (id, on) => document.getElementById(id)
            .classList.toggle('noVNC_hidden', !on);
        const saved = v.has(UI.serverId);
        const remember = document.getElementById('noVNC_remember').checked;
        show('noVNC_vault_saved', saved);
        show('noVNC_vault_use', saved && !v.unlocked);
        show('noVNC_vault_pass_block',
             !v.unlocked && (remember || saved));
        show('noVNC_vault_pass2_block', !v.unlocked && !v.exists && remember);
    },

    async vaultPrepare(askedForPassword) {
        const block = document.getElementById('noVNC_vault_block');
        if (!askedForPassword || !UI.vaultAvailable()) {
            block.classList.add('noVNC_hidden');
            return;
        }
        UI.vaultMsg("");
        document.getElementById('noVNC_remember').checked = false;
        block.classList.remove('noVNC_hidden');
        if (UI.vault.unlocked && UI.vault.has(UI.serverId) && !UI.savedTried) {
            UI.savedTried = true;
            const saved = await UI.vault.load(UI.serverId);
            if (saved !== null) {
                UI.sendSaved(saved);
                return;
            }
        }
        UI.vaultLayout();
    },

    sendSaved(password) {
        const name = document.getElementById('noVNC_username_input').value;
        UI.usedSaved = true;
        UI.rfb.sendCredentials({ username: name, password: password });
        UI.reconnectPassword = password;
        UI.vaultClearFields();
        document.getElementById('noVNC_credentials_dlg')
            .classList.remove('noVNC_open');
        UI.hideStatus();
        UI.showStatus(_("Using the saved password"));
    },

    async vaultUseSaved() {
        const pass = document.getElementById('noVNC_vault_pass').value;
        if (!await UI.vault.unlock(pass)) {
            UI.vaultMsg(_("Wrong passphrase"));
            return;
        }
        const saved = await UI.vault.load(UI.serverId);
        if (saved === null) {
            UI.vaultMsg(_("The saved password could not be read"));
            UI.vaultLayout();
            return;
        }
        UI.savedTried = true;
        UI.sendSaved(saved);
    },

    // Makes sure the vault can be written to: creates it or unlocks it with
    // the passphrase typed in the dialog. false (and a message) if that failed.
    async vaultUnlockForSave() {
        const v = UI.vault;
        if (v.unlocked) { return true; }
        const pass = document.getElementById('noVNC_vault_pass').value;
        if (v.exists) {
            if (!await v.unlock(pass)) {
                UI.vaultMsg(_("Wrong passphrase"));
                return false;
            }
            return true;
        }
        const pass2 = document.getElementById('noVNC_vault_pass2').value;
        if (pass.length < 6) {
            UI.vaultMsg(_("Use a passphrase of at least 6 characters"));
            return false;
        }
        if (pass !== pass2) {
            UI.vaultMsg(_("The two passphrases are different"));
            return false;
        }
        await v.create(pass);
        return true;
    },

    async vaultSavePending() {
        const p = UI.pendingSave;
        UI.pendingSave = null;
        if (!p || !UI.vaultAvailable() || !UI.vault.unlocked) { return; }
        try {
            await UI.vault.save(p.id, p.password);
            UI.showStatus(_("Password saved (encrypted)"));
        } catch (err) {
            Log.Warn("Could not save the password: " + err);
        }
        UI.vaultSettingsUpdate();
    },

    vaultSettingsUpdate() {
        const item = document.getElementById('noVNC_vault_settings');
        if (!UI.vaultAvailable()) {
            item.classList.add('noVNC_hidden');
            return;
        }
        item.classList.remove('noVNC_hidden');
        const id = UI.currentServerId();
        const n = UI.vault.ids().length;
        document.getElementById('noVNC_vault_settings_status').textContent =
            n + " " + _("saved") + (UI.vault.has(id) ? " (" + _("this server: yes") + ")" : "") +
            (UI.vault.exists ? (UI.vault.unlocked ? " \u2014 " + _("unlocked") : " \u2014 " + _("locked")) : "");
        document.getElementById('noVNC_vault_forget').disabled = !UI.vault.has(id);
        document.getElementById('noVNC_vault_forget_all').disabled = !UI.vault.exists;
        document.getElementById('noVNC_vault_lock').disabled = !UI.vault.unlocked;
    },

    vaultForgetServer() {
        UI.vault.forget(UI.currentServerId());
        UI.vaultSettingsUpdate();
    },

    vaultForgetAll() {
        if (window.confirm(_("Forget all saved passwords?"))) {
            UI.vault.clear();
            UI.vaultSettingsUpdate();
        }
    },

    vaultLock() {
        UI.vault.lock();
        UI.vaultSettingsUpdate();
    },

/* ------^-------
 *  /PASSWORD
 * ==============
 *   FULLSCREEN
 * ------v------*/

    toggleFullscreen() {
        if (document.fullscreenElement || // alternative standard method
            document.mozFullScreenElement || // currently working methods
            document.webkitFullscreenElement ||
            document.msFullscreenElement) {
            if (document.exitFullscreen) {
                document.exitFullscreen();
            } else if (document.mozCancelFullScreen) {
                document.mozCancelFullScreen();
            } else if (document.webkitExitFullscreen) {
                document.webkitExitFullscreen();
            } else if (document.msExitFullscreen) {
                document.msExitFullscreen();
            }
        } else {
            if (document.documentElement.requestFullscreen) {
                document.documentElement.requestFullscreen();
            } else if (document.documentElement.mozRequestFullScreen) {
                document.documentElement.mozRequestFullScreen();
            } else if (document.documentElement.webkitRequestFullscreen) {
                document.documentElement.webkitRequestFullscreen(Element.ALLOW_KEYBOARD_INPUT);
            } else if (document.body.msRequestFullscreen) {
                document.body.msRequestFullscreen();
            }
        }
        UI.updateFullscreenButton();
    },

    updateFullscreenButton() {
        if (document.fullscreenElement || // alternative standard method
            document.mozFullScreenElement || // currently working methods
            document.webkitFullscreenElement ||
            document.msFullscreenElement ) {
            document.getElementById('noVNC_fullscreen_button')
                .classList.add("noVNC_selected");
        } else {
            document.getElementById('noVNC_fullscreen_button')
                .classList.remove("noVNC_selected");
        }
    },

/* ------^-------
 *  /FULLSCREEN
 * ==============
 *     RESIZE
 * ------v------*/

    // Apply remote resizing or local scaling
    applyResizeMode() {
        if (!UI.rfb) return;

        UI.rfb.scaleViewport = UI.getSetting('resize') === 'scale';
        UI.rfb.resizeSession = UI.getSetting('resize') === 'remote';
    },

/* ------^-------
 *    /RESIZE
 * ==============
 * VIEW CLIPPING
 * ------v------*/

    // Update viewport clipping property for the connection. The normal
    // case is to get the value from the setting. There are special cases
    // for when the viewport is scaled or when a touch device is used.
    updateViewClip() {
        if (!UI.rfb) return;

        const scaling = UI.getSetting('resize') === 'scale';

        // Some platforms have overlay scrollbars that are difficult
        // to use in our case, which means we have to force panning
        // FIXME: Working scrollbars can still be annoying to use with
        //        touch, so we should ideally be able to have both
        //        panning and scrollbars at the same time

        let brokenScrollbars = false;

        if (!hasScrollbarGutter) {
            if (isIOS() || isAndroid() || isMac() || isChromeOS()) {
                brokenScrollbars = true;
            }
        }

        if (scaling) {
            // Can't be clipping if viewport is scaled to fit
            UI.forceSetting('view_clip', false);
            UI.rfb.clipViewport  = false;
        } else if (brokenScrollbars) {
            UI.forceSetting('view_clip', true);
            UI.rfb.clipViewport = true;
        } else {
            UI.enableSetting('view_clip');
            UI.rfb.clipViewport = UI.getSetting('view_clip');
        }

        // Changing the viewport may change the state of
        // the dragging button
        UI.updateViewDrag();
    },

/* ------^-------
 * /VIEW CLIPPING
 * ==============
 *    VIEWDRAG
 * ------v------*/

    toggleViewDrag() {
        if (!UI.rfb) return;

        UI.rfb.dragViewport = !UI.rfb.dragViewport;
        UI.updateViewDrag();
    },

    updateViewDrag() {
        if (!UI.connected) return;

        const viewDragButton = document.getElementById('noVNC_view_drag_button');

        if ((!UI.rfb.clipViewport || !UI.rfb.clippingViewport) &&
            UI.rfb.dragViewport) {
            // We are no longer clipping the viewport. Make sure
            // viewport drag isn't active when it can't be used.
            UI.rfb.dragViewport = false;
        }

        if (UI.rfb.dragViewport) {
            viewDragButton.classList.add("noVNC_selected");
        } else {
            viewDragButton.classList.remove("noVNC_selected");
        }

        if (UI.rfb.clipViewport) {
            viewDragButton.classList.remove("noVNC_hidden");
        } else {
            viewDragButton.classList.add("noVNC_hidden");
        }

        viewDragButton.disabled = !UI.rfb.clippingViewport;
    },

/* ------^-------
 *   /VIEWDRAG
 * ==============
 *    QUALITY
 * ------v------*/

    updateQuality() {
        if (!UI.rfb) return;

        UI.rfb.qualityLevel = parseInt(UI.getSetting('quality'));
    },

/* ------^-------
 *   /QUALITY
 * ==============
 *  COMPRESSION
 * ------v------*/

    updateCompression() {
        if (!UI.rfb) return;

        UI.rfb.compressionLevel = parseInt(UI.getSetting('compression'));
    },

/* ------^-------
 *  /COMPRESSION
 * ==============
 *    KEYBOARD
 * ------v------*/

    showVirtualKeyboard() {
        if (!isTouchDevice) return;

        const input = document.getElementById('noVNC_keyboardinput');

        if (document.activeElement == input) return;

        input.focus();

        try {
            const l = input.value.length;
            // Move the caret to the end
            input.setSelectionRange(l, l);
        } catch (err) {
            // setSelectionRange is undefined in Google Chrome
        }
    },

    hideVirtualKeyboard() {
        if (!isTouchDevice) return;

        const input = document.getElementById('noVNC_keyboardinput');

        if (document.activeElement != input) return;

        input.blur();
    },

    toggleVirtualKeyboard() {
        if (document.getElementById('noVNC_keyboard_button')
            .classList.contains("noVNC_selected")) {
            UI.hideVirtualKeyboard();
        } else {
            UI.showVirtualKeyboard();
        }
    },

    onfocusVirtualKeyboard(event) {
        document.getElementById('noVNC_keyboard_button')
            .classList.add("noVNC_selected");
        if (UI.rfb) {
            UI.rfb.focusOnClick = false;
        }
    },

    onblurVirtualKeyboard(event) {
        document.getElementById('noVNC_keyboard_button')
            .classList.remove("noVNC_selected");
        if (UI.rfb) {
            UI.rfb.focusOnClick = true;
        }
    },

    keepVirtualKeyboard(event) {
        const input = document.getElementById('noVNC_keyboardinput');

        // Only prevent focus change if the virtual keyboard is active
        if (document.activeElement != input) {
            return;
        }

        // Only allow focus to move to other elements that need
        // focus to function properly
        if (event.target.form !== undefined) {
            switch (event.target.type) {
                case 'text':
                case 'email':
                case 'search':
                case 'password':
                case 'tel':
                case 'url':
                case 'textarea':
                case 'select-one':
                case 'select-multiple':
                    return;
            }
        }

        event.preventDefault();
    },

    keyboardinputReset() {
        const kbi = document.getElementById('noVNC_keyboardinput');
        kbi.value = new Array(UI.defaultKeyboardinputLen).join("_");
        UI.lastKeyboardinput = kbi.value;
    },

    keyEvent(keysym, code, down) {
        if (!UI.rfb) return;

        UI.rfb.sendKey(keysym, code, down);
    },

    // When normal keyboard events are left uncought, use the input events from
    // the keyboardinput element instead and generate the corresponding key events.
    // This code is required since some browsers on Android are inconsistent in
    // sending keyCodes in the normal keyboard events when using on screen keyboards.
    keyInput(event) {

        if (!UI.rfb) return;

        const newValue = event.target.value;

        if (!UI.lastKeyboardinput) {
            UI.keyboardinputReset();
        }
        const oldValue = UI.lastKeyboardinput;

        let newLen;
        try {
            // Try to check caret position since whitespace at the end
            // will not be considered by value.length in some browsers
            newLen = Math.max(event.target.selectionStart, newValue.length);
        } catch (err) {
            // selectionStart is undefined in Google Chrome
            newLen = newValue.length;
        }
        const oldLen = oldValue.length;

        let inputs = newLen - oldLen;
        let backspaces = inputs < 0 ? -inputs : 0;

        // Compare the old string with the new to account for
        // text-corrections or other input that modify existing text
        for (let i = 0; i < Math.min(oldLen, newLen); i++) {
            if (newValue.charAt(i) != oldValue.charAt(i)) {
                inputs = newLen - i;
                backspaces = oldLen - i;
                break;
            }
        }

        // Send the key events
        for (let i = 0; i < backspaces; i++) {
            UI.rfb.sendKey(KeyTable.XK_BackSpace, "Backspace");
        }
        for (let i = newLen - inputs; i < newLen; i++) {
            UI.rfb.sendKey(keysyms.lookup(newValue.charCodeAt(i)));
        }

        // Control the text content length in the keyboardinput element
        if (newLen > 2 * UI.defaultKeyboardinputLen) {
            UI.keyboardinputReset();
        } else if (newLen < 1) {
            // There always have to be some text in the keyboardinput
            // element with which backspace can interact.
            UI.keyboardinputReset();
            // This sometimes causes the keyboard to disappear for a second
            // but it is required for the android keyboard to recognize that
            // text has been added to the field
            event.target.blur();
            // This has to be ran outside of the input handler in order to work
            setTimeout(event.target.focus.bind(event.target), 0);
        } else {
            UI.lastKeyboardinput = newValue;
        }
    },

/* ------^-------
 *   /KEYBOARD
 * ==============
 *   EXTRA KEYS
 * ------v------*/

    openExtraKeys() {
        UI.closeAllPanels();
        UI.openControlbar();

        document.getElementById('noVNC_modifiers')
            .classList.add("noVNC_open");
        document.getElementById('noVNC_toggle_extra_keys_button')
            .classList.add("noVNC_selected");
    },

    closeExtraKeys() {
        document.getElementById('noVNC_modifiers')
            .classList.remove("noVNC_open");
        document.getElementById('noVNC_toggle_extra_keys_button')
            .classList.remove("noVNC_selected");
    },

    toggleExtraKeys() {
        if (document.getElementById('noVNC_modifiers')
            .classList.contains("noVNC_open")) {
            UI.closeExtraKeys();
        } else  {
            UI.openExtraKeys();
        }
    },

    sendEsc() {
        UI.sendKey(KeyTable.XK_Escape, "Escape");
    },

    sendTab() {
        UI.sendKey(KeyTable.XK_Tab, "Tab");
    },

    toggleCtrl() {
        const btn = document.getElementById('noVNC_toggle_ctrl_button');
        if (btn.classList.contains("noVNC_selected")) {
            UI.sendKey(KeyTable.XK_Control_L, "ControlLeft", false);
            btn.classList.remove("noVNC_selected");
        } else {
            UI.sendKey(KeyTable.XK_Control_L, "ControlLeft", true);
            btn.classList.add("noVNC_selected");
        }
    },

    toggleWindows() {
        const btn = document.getElementById('noVNC_toggle_windows_button');
        if (btn.classList.contains("noVNC_selected")) {
            UI.sendKey(KeyTable.XK_Super_L, "MetaLeft", false);
            btn.classList.remove("noVNC_selected");
        } else {
            UI.sendKey(KeyTable.XK_Super_L, "MetaLeft", true);
            btn.classList.add("noVNC_selected");
        }
    },

    toggleAlt() {
        const btn = document.getElementById('noVNC_toggle_alt_button');
        if (btn.classList.contains("noVNC_selected")) {
            UI.sendKey(KeyTable.XK_Alt_L, "AltLeft", false);
            btn.classList.remove("noVNC_selected");
        } else {
            UI.sendKey(KeyTable.XK_Alt_L, "AltLeft", true);
            btn.classList.add("noVNC_selected");
        }
    },

    sendCtrlAltDel() {
        UI.rfb.sendCtrlAltDel();
        // See below
        UI.rfb.focus();
        UI.idleControlbar();
    },

    sendKey(keysym, code, down) {
        UI.rfb.sendKey(keysym, code, down);

        // Move focus to the screen in order to be able to use the
        // keyboard right after these extra keys.
        // The exception is when a virtual keyboard is used, because
        // if we focus the screen the virtual keyboard would be closed.
        // In this case we focus our special virtual keyboard input
        // element instead.
        if (document.getElementById('noVNC_keyboard_button')
            .classList.contains("noVNC_selected")) {
            document.getElementById('noVNC_keyboardinput').focus();
        } else {
            UI.rfb.focus();
        }
        // fade out the controlbar to highlight that
        // the focus has been moved to the screen
        UI.idleControlbar();
    },

/* ------^-------
 *   /EXTRA KEYS
 * ==============
 *     MISC
 * ------v------*/

    updateViewOnly() {
        if (!UI.rfb) return;
        UI.rfb.viewOnly = UI.getSetting('view_only');
        UI.updateMicrophoneButton();
        UI.updateGamepadButton();

        UI.updateBeforeUnload();

        // Hide input related buttons in view only mode
        if (UI.rfb.viewOnly) {
            document.getElementById('noVNC_keyboard_button')
                .classList.add('noVNC_hidden');
            document.getElementById('noVNC_toggle_extra_keys_button')
                .classList.add('noVNC_hidden');
            document.getElementById('noVNC_clipboard_button')
                .classList.add('noVNC_hidden');
        } else {
            document.getElementById('noVNC_keyboard_button')
                .classList.remove('noVNC_hidden');
            document.getElementById('noVNC_toggle_extra_keys_button')
                .classList.remove('noVNC_hidden');
            document.getElementById('noVNC_clipboard_button')
                .classList.remove('noVNC_hidden');
        }
    },

    updateClipboard() {
        browserAsyncClipboardSupport()
            .then((support) => {
                if (support === 'unsupported') {
                    // Use fallback clipboard panel
                    return;
                }
                if (support === 'denied' || support === 'available') {
                    UI.closeClipboardPanel();
                    document.getElementById('noVNC_clipboard_button')
                        .classList.add('noVNC_hidden');
                    document.getElementById('noVNC_clipboard_button')
                        .removeEventListener('click', UI.toggleClipboardPanel);
                    document.getElementById('noVNC_clipboard_text')
                        .removeEventListener('change', UI.clipboardSend);
                    if (UI.rfb) {
                        UI.rfb.removeEventListener('clipboard', UI.clipboardReceive);
                    }
                }
            })
            .catch(() => {
                // Treat as unsupported
            });
    },

    updateAudioQuality() {
        // Restart a running stream so the new format applies
        if (UI.connected && UI.audioOn) {
            UI.toggleAudio();
            UI.toggleAudio();
        }
    },

    updateShowStats() {
        if (UI.connected && UI.getSetting('show_stats')) {
            startStats(UI.rfb);
        } else {
            stopStats();
        }
    },

    updateShowDotCursor() {
        if (!UI.rfb) return;
        UI.rfb.showDotCursor = UI.getSetting('show_dot');
    },

    updateLogging() {
        WebUtil.initLogging(UI.getSetting('logging'));
    },

    updateDesktopName(e) {
        UI.desktopName = e.detail.name;
        // Display the desktop name in the document title
        document.title = e.detail.name + " - " + PAGE_TITLE;
    },

    updateRequestWakelock() {
        if (!UI.rfb) return;
        if (UI.getSetting('keep_device_awake')) {
            UI.wakeLockManager.acquire();
        } else {
            UI.wakeLockManager.release();
        }
    },


    bell(e) {
        if (UI.getSetting('bell') === 'on') {
            const promise = document.getElementById('noVNC_bell').play();
            // The standards disagree on the return value here
            if (promise) {
                promise.catch((e) => {
                    if (e.name === "NotAllowedError") {
                        // Ignore when the browser doesn't let us play audio.
                        // It is common that the browsers require audio to be
                        // initiated from a user action.
                    } else {
                        Log.Error("Unable to play bell: " + e);
                    }
                });
            }
        }
    },

    //Helper to add options to dropdown.
    addOption(selectbox, text, value) {
        const optn = document.createElement("OPTION");
        optn.text = text;
        optn.value = value;
        selectbox.options.add(optn);
    },

/* ------^-------
 *    /MISC
 * ==============
 */
};

export default UI;
