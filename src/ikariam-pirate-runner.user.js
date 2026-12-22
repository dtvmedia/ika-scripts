// ==UserScript==
// @name         Ikariam Pirate Runner
// @namespace    https://github.com/dtvmedia/ika-scripts
// @version      0.11.0
// @description  Startet in der offenen Piratenfestung automatisch die nächste Kaperfahrt. Verarbeitet Captchas sofort via 2Captcha und gibt/bestätigt sie nach 20-60s Verzögerung.
// @author       Blackbird, Domi95
// @homepageURL  https://github.com/dtvmedia/ika-scripts
// @supportURL   https://github.com/dtvmedia/ika-scripts/issues
// @match        https://*.ikariam.gameforge.com/*
// @exclude      https://lobby.ikariam.gameforge.com/*
// @icon         https://www.google.com/s2/favicons?domain=ikariam.com
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @connect      api.2captcha.com
// @updateURL    https://raw.githubusercontent.com/dtvmedia/ika-scripts/master/src/ikariam-pirate-runner.user.js
// @downloadURL  https://raw.githubusercontent.com/dtvmedia/ika-scripts/master/src/ikariam-pirate-runner.user.js
// ==/UserScript==

(function () {
    'use strict';

    // ------------------ CONFIG AREA START -------------------

    const CFG_CHECK_MIN_SEC = 5;           // Minimales Prüfintervall
    const CFG_CHECK_MAX_SEC = 12;          // Maximales Prüfintervall
    const CFG_REMIND_SEC = 30;             // Repeat the sound while the captcha needs manual input
    const CFG_SOLVER_TIMEOUT_SEC = 150;    // Captcha still open after this time: treat 2Captcha as failed
    const CFG_2CAPTCHA_AUTO_SOLVE = true;  // Captcha sofort an 2Captcha senden, wenn Key gesetzt ist
    const CFG_SUBMIT_DELAY_MIN_SEC = 20;   // Minimale Wartezeit (Sek.) bis Eingabe & Bestätigen
    const CFG_SUBMIT_DELAY_MAX_SEC = 60;   // Maximale Wartezeit (Sek.) bis Eingabe & Bestätigen
    const CFG_AUTO_SUBMIT = true;          // Nach Eintragen automatisch Bestätigen-Button klicken
    const CFG_2CAPTCHA_POLL_MS = 4000;     // Abfrageintervall für getTaskResult

    // ------------------ CONFIG AREA END -------------------

    const STORAGE_KEY = 'ikePiratesHelperActive';
    const SOUND_STORAGE_KEY = 'ikePiratesHelperSound';
    const API_KEY_STORAGE = 'ike2CaptchaApiKey';
    const CAPTURE_SELECTOR = 'a.button.capture:not(.button_disabled)';

    let memoryApiKey = '';

    function randomInt(min, max) {
        return Math.floor(Math.random() * (max - min + 1)) + min;
    }

    function getApiKey() {
        try {
            if (typeof GM_getValue === 'function') {
                const v = String(GM_getValue(API_KEY_STORAGE, '') || '').replace(/\s+/g, '');
                if (v) {
                    memoryApiKey = v;
                    return v;
                }
            }
        } catch (e) {}

        try {
            const ls = String(localStorage.getItem(API_KEY_STORAGE) || '').replace(/\s+/g, '');
            if (ls) {
                memoryApiKey = ls;
                return ls;
            }
        } catch (e) {}

        return String(memoryApiKey || '').replace(/\s+/g, '');
    }

    function setApiKey(val) {
        const clean = String(val ?? '').trim();
        memoryApiKey = clean;

        try {
            if (clean) {
                localStorage.setItem(API_KEY_STORAGE, clean);
            } else {
                localStorage.removeItem(API_KEY_STORAGE);
            }
        } catch (e) {}

        try {
            if (typeof GM_setValue === 'function') {
                GM_setValue(API_KEY_STORAGE, clean);
            }
        } catch (e) {}
    }

    function postJson(url, payload) {
        return new Promise((resolve, reject) => {
            if (typeof GM_xmlhttpRequest === 'function') {
                GM_xmlhttpRequest({
                    method: 'POST',
                    url,
                    headers: { 'Content-Type': 'application/json' },
                    data: JSON.stringify(payload),
                    onload: (res) => {
                        try {
                            resolve(JSON.parse(res.responseText));
                        } catch (e) {
                            reject(new Error('Ungültige JSON-Antwort von 2Captcha'));
                        }
                    },
                    onerror: () => reject(new Error('Netzwerkfehler bei 2Captcha (GM_xmlhttpRequest)'))
                });
                return;
            }

            fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            })
                .then((r) => {
                    if (!r.ok) throw new Error(`HTTP ${r.status} von 2Captcha`);
                    return r.json();
                })
                .then(resolve)
                .catch(reject);
        });
    }

    function imageToBase64(img) {
        return new Promise((resolve, reject) => {
            const w = img.naturalWidth;
            const h = img.naturalHeight;
            if (!w || !h) {
                reject(new Error('Captcha-Bild hat keine Abmessungen'));
                return;
            }

            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);

            try {
                const dataUrl = canvas.toDataURL('image/png');
                const base64 = dataUrl.split(',')[1];
                if (!base64) throw new Error('Leerer Base64-String');
                resolve(base64);
            } catch (e) {
                reject(new Error('Canvas-Export fehlgeschlagen (ggf. CORS auf Bild): ' + e.message));
            }
        });
    }

    async function solveWith2Captcha(img, onStatus) {
        const apiKey = getApiKey();
        if (!apiKey) {
            throw new Error('Kein 2Captcha API-Key hinterlegt');
        }

        onStatus?.('Sende Captcha an 2Captcha…');
        const bodyBase64 = await imageToBase64(img);

        const createRes = await postJson('https://api.2captcha.com/createTask', {
            clientKey: apiKey,
            task: {
                type: 'ImageToTextTask',
                body: bodyBase64,
                case: false
            }
        });

        if (!createRes || createRes.errorId !== 0 || !createRes.taskId) {
            throw new Error(createRes?.errorDescription || createRes?.errorCode || 'createTask fehlgeschlagen');
        }

        const taskId = createRes.taskId;
        onStatus?.('Warte auf Lösung von 2Captcha…');

        const maxAttempts = 30;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            await new Promise((r) => setTimeout(r, CFG_2CAPTCHA_POLL_MS));

            const res = await postJson('https://api.2captcha.com/getTaskResult', {
                clientKey: apiKey,
                taskId
            });

            if (!res || res.errorId !== 0) {
                throw new Error(res?.errorDescription || res?.errorCode || 'getTaskResult fehlgeschlagen');
            }

            if (res.status === 'ready' && res.solution?.text) {
                return res.solution.text.trim();
            }

            if (res.status !== 'processing') {
                throw new Error('Unerwarteter 2Captcha-Status: ' + res.status);
            }
        }

        throw new Error('Zeitüberschreitung beim Warten auf 2Captcha');
    }

    class PiratesHelper {
        constructor() {
            this.active = localStorage.getItem(STORAGE_KEY) !== '0';
            this.soundOn = localStorage.getItem(SOUND_STORAGE_KEY) !== '0';
            this.captchaSince = null;
            this.solverFailed = false;
            this.lastBeep = 0;
            this.activeCaptchaKey = null;
            this.submitAt = null;
            this.solvingCaptchaKey = null;
            this.solvedText = null;
            this.submittedCaptchaKey = null;
            this.solverStatusText = '';
        }

        start() {
            const scheduleCheck = () => {
                const delay = randomInt(CFG_CHECK_MIN_SEC, CFG_CHECK_MAX_SEC) * 1000;

                setTimeout(() => {
                    try {
                        this.check();
                    } catch (err) {
                        this.solverStatusText = 'Skriptfehler in check(): ' + (err?.message || err);
                        this.renderStatus();
                    }
                    scheduleCheck();
                }, delay);
            };

            scheduleCheck();

            let t = null;
            new MutationObserver(() => {
                clearTimeout(t);
                t = setTimeout(() => {
                    try {
                        this.renderStatus();
                        this.processCaptchaWorkflow();
                    } catch (err) {
                        this.solverStatusText = 'Skriptfehler in UI/Captcha: ' + (err?.message || err);
                        this.renderStatus();
                    }
                }, 100);
            }).observe(document.body, {
                childList: true,
                subtree: true
            });

            this.renderStatus();
        }

        // Für die Anzeige zählt nur das sichtbare Piratenfestungs-Fenster; getTemplateData().view
        // bleibt nach dem Wechsel in ein anderes Fenster auf pirateFortress stehen
        fortressBox() {
            return $('#pirateFortress.mainContentBox:visible, #pirateFortress:visible').first();
        }

        isFortressOpen() {
            try {
                const view = window.ikariam?.getTemplateData?.()?.view;
                if (view === 'pirateFortress') return true;
                return Boolean(
                    document.querySelector('#pirateCaptureBox, #pirateFortress, [id*="pirate" i], a.button.capture')
                );
            } catch (e) {
                return Boolean(
                    document.querySelector('#pirateCaptureBox, #pirateFortress, [id*="pirate" i], a.button.capture')
                );
            }
        }

        hasCaptcha() {
            const input = document.getElementById('captcha');
            if (input) {
                const rect = input.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0) return true;
            }
            return Boolean(document.querySelector('.captchaImage, img[src*="captcha" i]'));
        }

        getCaptchaImage() {
            return (
                document.querySelector('#captcha .captchaImage, #captcha img') ||
                document.querySelector('.captchaImage, img[src*="captcha" i]')
            );
        }

        needsManualInput() {
            if (!CFG_2CAPTCHA_AUTO_SOLVE || !getApiKey() || this.solverFailed) return true;
            return this.captchaSince !== null && Date.now() - this.captchaSince >= CFG_SOLVER_TIMEOUT_SEC * 1000;
        }

        resetCaptchaState() {
            this.captchaSince = null;
            this.solverFailed = false;
            this.activeCaptchaKey = null;
            this.submitAt = null;
            this.solvingCaptchaKey = null;
            this.solvedText = null;
            this.submittedCaptchaKey = null;
            this.solverStatusText = '';
        }

        ensureCaptchaSession(captchaKey) {
            if (this.activeCaptchaKey !== captchaKey) {
                this.activeCaptchaKey = captchaKey;
                this.solverFailed = false;
                const delaySec = randomInt(CFG_SUBMIT_DELAY_MIN_SEC, CFG_SUBMIT_DELAY_MAX_SEC);
                this.submitAt = Date.now() + delaySec * 1000;
                this.solvingCaptchaKey = null;
                this.solvedText = null;
                this.submittedCaptchaKey = null;
                this.solverStatusText = `Captcha erkannt – 2Captcha läuft sofort, Eingabe/Bestätigen in ${delaySec}s…`;
            }
        }

        findCaptchaInput() {
            const byId = document.getElementById('captcha');
            if (byId && !byId.disabled && byId.tagName === 'INPUT') {
                const rect = byId.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0) return byId;
            }

            const candidates = Array.from(document.querySelectorAll(
                'input[name="captcha"], input[name*="captcha" i], input[id*="captcha" i]'
            )).filter((el) => {
                if (!el || el.disabled) return false;
                const type = (el.type || '').toLowerCase();
                if (['hidden', 'submit', 'button', 'checkbox', 'radio', 'file', 'image'].includes(type)) {
                    return false;
                }
                const rect = el.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0;
            });

            return candidates[0] || null;
        }

        findSubmitButton(input) {
            const scope = input?.closest('form, #pirateCaptureBox, #pirateFortress') || document;

            const kapernBtn = Array.from(scope.querySelectorAll('input[type="submit"]')).find((el) => {
                if (!el || el.disabled) return false;
                const val = (el.value || '').trim().toLowerCase();
                const rect = el.getBoundingClientRect();
                return val === 'kapern' && rect.width > 0 && rect.height > 0;
            });
            if (kapernBtn) return kapernBtn;

            const fallbackBtn = Array.from(scope.querySelectorAll('input[type="submit"], button[type="submit"]')).find((el) => {
                if (!el || el.disabled) return false;
                const rect = el.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0;
            });

            return fallbackBtn || null;
        }

        fillAndSubmitCaptcha(solution) {
            const input = this.findCaptchaInput();
            if (!input) return { filled: false, submitted: false };

            input.focus();
            input.value = solution;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('keyup', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            input.dispatchEvent(new Event('blur', { bubbles: true }));

            let submitted = false;
            if (CFG_AUTO_SUBMIT) {
                const submitBtn = this.findSubmitButton(input);
                if (submitBtn) {
                    submitBtn.click();
                    submitted = true;
                } else {
                    const form = input.closest('form');
                    if (form) {
                        if (typeof form.requestSubmit === 'function') {
                            form.requestSubmit();
                        } else {
                            form.submit();
                        }
                        submitted = true;
                    }
                }
            }

            return { filled: true, submitted };
        }

        async processCaptchaWorkflow() {
            try {
                if (!CFG_2CAPTCHA_AUTO_SOLVE || !this.active || !this.hasCaptcha()) return;
                const img = this.getCaptchaImage();
                if (!img) {
                    this.solverStatusText = '2Captcha: Captcha-Bild nicht gefunden';
                    this.renderStatus();
                    return;
                }

                if (!img.complete || !img.naturalWidth) {
                    this.solverStatusText = '2Captcha: warte auf Captcha-Bild…';
                    this.renderStatus();
                    img.addEventListener('load', () => this.processCaptchaWorkflow(), { once: true });
                    return;
                }

                const apiKey = getApiKey();
                if (!apiKey) {
                    this.solverStatusText = '2Captcha: kein Key hinterlegt';
                    this.renderStatus();
                    return;
                }

                const captchaKey = `${img.currentSrc || img.src}::${img.naturalWidth}x${img.naturalHeight}`;
                this.ensureCaptchaSession(captchaKey);

                if (this.solvingCaptchaKey !== captchaKey) {
                    this.solvingCaptchaKey = captchaKey;
                    solveWith2Captcha(img, (msg) => {
                        if (this.activeCaptchaKey !== captchaKey || this.solvedText) return;
                        const rem = Math.max(0, Math.ceil((this.submitAt - Date.now()) / 1000));
                        this.solverStatusText = `${msg} (Eingabe in ${rem}s)`;
                        this.renderStatus();
                    })
                        .then((text) => {
                            if (this.activeCaptchaKey !== captchaKey) return;
                            this.solvedText = text;
                            const rem = Math.max(0, Math.ceil((this.submitAt - Date.now()) / 1000));
                            this.solverStatusText = rem > 0
                                ? `2Captcha fertig – warte noch ${rem}s bis Eingabe/Bestätigen…`
                                : '2Captcha fertig – führe Eingabe/Bestätigen aus…';
                            this.renderStatus();
                            this.processCaptchaWorkflow();
                        })
                        .catch((err) => {
                            if (this.activeCaptchaKey !== captchaKey) return;
                            this.solverFailed = true;
                            this.solverStatusText = `2Captcha-Fehler: ${err?.message || err}`;
                            this.renderStatus();
                        });
                }

                if (!this.solvedText || this.submittedCaptchaKey === captchaKey) {
                    this.renderStatus();
                    return;
                }

                const remainingSec = Math.ceil((this.submitAt - Date.now()) / 1000);
                if (remainingSec > 0) {
                    this.solverStatusText = `2Captcha bereit – Eingabe & Bestätigen in ${remainingSec}s…`;
                    this.renderStatus();
                    return;
                }

                this.submittedCaptchaKey = captchaKey;
                const { filled, submitted } = this.fillAndSubmitCaptcha(this.solvedText);
                this.solverFailed = !submitted;
                if (!filled) {
                    this.solverStatusText = `2Captcha Lösung "${this.solvedText}" (Eingabefeld nicht gefunden)`;
                } else if (submitted) {
                    this.solverStatusText = `2Captcha "${this.solvedText}" eingegeben & bestätigt`;
                } else {
                    this.solverStatusText = `2Captcha "${this.solvedText}" eingetragen (bitte bestätigen)`;
                }
                this.renderStatus();
            } catch (err) {
                this.solverFailed = true;
                this.solverStatusText = `Workflow-Fehler: ${err?.message || err}`;
                this.renderStatus();
            }
        }

        check() {
            if (!this.isFortressOpen()) {
                this.resetCaptchaState();
                return;
            }

            this.renderStatus();

            if (!this.active) {
                this.resetCaptchaState();
                return;
            }

            if (this.hasCaptcha()) {
                const now = Date.now();

                if (this.captchaSince === null) {
                    this.captchaSince = now;
                }

                this.processCaptchaWorkflow();

                if (this.soundOn && this.needsManualInput() && now - this.lastBeep >= CFG_REMIND_SEC * 1000) {
                    this.lastBeep = now;
                    this.beep();
                }

                return;
            }

            this.resetCaptchaState();

            const button = $(CAPTURE_SELECTOR).first();

            if (button.length > 0) {
                button.click();
            }
        }

        renderStatus() {
            const fortress = this.fortressBox();
            // Kasten aus allen anderen Fenstern entfernen
            $('.ike-pirate-auto').filter((i, el) => !fortress.length || !$.contains(fortress[0], el)).remove();
            if (!fortress.length) {
                return;
            }

            const box = fortress.find('#pirateCaptureBox .content').first();
            const target = box.length ? box : fortress.find('.mainContent').first();

            if (target.length === 0) {
                return;
            }

            let bar = target.children('.ike-pirate-auto');

            if (bar.length === 0) {
                bar = $(`
                    <div class="ike-pirate-auto" style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 6px 10px 8px; padding: 4px 0 8px; border-bottom: 1px solid #CCA569;">
                        <span class="ike-pirate-text" style="flex: 1; min-width: 200px;"></span>
                        <input type="password" class="ike-2captcha-key" placeholder="2Captcha API-Key" style="width: 150px; padding: 2px 6px;">
                        <a href="#" class="button ike-2captcha-save" style="margin: 0; padding: 2px 8px;">Key speichern</a>
                        <a href="#" class="button ike-pirate-sound" style="margin: 0; padding: 2px 8px;" title="Ton, wenn du ein Captcha selbst eingeben musst"></a>
                        <a href="#" class="button ike-pirate-toggle" style="margin: 0;"></a>
                        <div class="ike-2captcha-status" style="width: 100%; font-size: 12px; color: #5a3a16;"></div>
                    </div>
                `);

                bar.find('.ike-2captcha-key').val(getApiKey());

                bar.find('.ike-2captcha-save').on('click', (e) => {
                    e.preventDefault();
                    const rawVal = String(bar.find('.ike-2captcha-key').val() || '').trim();
                    if (!rawVal) {
                        setApiKey('');
                        this.solverStatusText = 'Kein Key eingegeben – API-Key wurde geleert.';
                    } else {
                        setApiKey(rawVal);
                        this.captchaSince = null;
                        this.solverFailed = false;
                        this.solvingCaptchaKey = null;
                        this.submittedCaptchaKey = null;
                        this.solverStatusText = '2Captcha API-Key gespeichert.';
                    }
                    this.renderStatus();
                    if (getApiKey()) this.processCaptchaWorkflow();
                    return false;
                });

                bar.find('.ike-pirate-sound').on('click', (e) => {
                    e.preventDefault();

                    this.soundOn = !this.soundOn;
                    localStorage.setItem(SOUND_STORAGE_KEY, this.soundOn ? '1' : '0');

                    this.renderStatus();
                    return false;
                });

                bar.find('.ike-pirate-toggle').on('click', (e) => {
                    e.preventDefault();

                    this.active = !this.active;
                    localStorage.setItem(STORAGE_KEY, this.active ? '1' : '0');

                    this.renderStatus();
                    if (this.active) this.processCaptchaWorkflow();
                    return false;
                });

                target.prepend(bar);
            }

            const keyInput = bar.find('.ike-2captcha-key');
            if (document.activeElement !== keyInput[0] && keyInput.val() !== getApiKey()) {
                keyInput.val(getApiKey());
            }

            let text;

            if (!this.active) {
                text = '<b>Automatische Kaperfahrt:</b> aus';
            } else if (this.hasCaptcha()) {
                text = '<b>Automatische Kaperfahrt:</b> <span class="red">pausiert – bitte Captcha eingeben</span>';
            } else if ($(CAPTURE_SELECTOR).length > 0) {
                text = '<b>Automatische Kaperfahrt:</b> an – startet gleich';
            } else {
                text = '<b>Automatische Kaperfahrt:</b> an – nächste Fahrt startet, sobald die Crew zurück ist';
            }

            const label = bar.find('.ike-pirate-text');
            if (label.html() !== text) {
                label.html(text);
            }

            const solverLine = bar.find('.ike-2captcha-status');
            const infoText = this.solverStatusText || (getApiKey() ? '2Captcha: Key aktiv' : '2Captcha: kein Key hinterlegt');
            if (solverLine.text() !== infoText) {
                solverLine.text(infoText);
            }

            const soundText = this.soundOn ? 'Ton: an' : 'Ton: aus';
            const soundToggle = bar.find('.ike-pirate-sound');
            if (soundToggle.text() !== soundText) {
                soundToggle.text(soundText);
            }

            const toggleText = this.active ? 'Ausschalten' : 'Einschalten';
            const toggle = bar.find('.ike-pirate-toggle');
            if (toggle.text() !== toggleText) {
                toggle.text(toggleText);
            }
        }

        beep() {
            try {
                const ctx = new (
                    window.AudioContext || window.webkitAudioContext
                )();

                [880, 1175, 880].forEach((freq, i) => {
                    const osc = ctx.createOscillator();
                    const gain = ctx.createGain();
                    const t = ctx.currentTime + i * 0.2;

                    osc.frequency.value = freq;

                    gain.gain.setValueAtTime(0.0001, t);
                    gain.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
                    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);

                    osc.connect(gain).connect(ctx.destination);

                    osc.start(t);
                    osc.stop(t + 0.19);
                });

                setTimeout(() => ctx.close(), 1000);
            } catch (e) {}
        }
    }

    let tries = 0;

    const timer = setInterval(() => {
        if (window.jQuery && document.body) {
            clearInterval(timer);
            new PiratesHelper().start();
        } else if (++tries > 100) {
            clearInterval(timer);
            if (document.body) {
                new PiratesHelper().start();
            }
        }
    }, 200);

})();
