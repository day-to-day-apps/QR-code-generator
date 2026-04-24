/* ===== QR Code Generator — Main App =====
   Wymaga: window.QR_I18N (i18n.js) + window.qrcode (CDN qrcode-generator).
   Generowanie w 100% client-side. */
(function () {
    'use strict';

    const SUPPORTED_LANGS = ['en','pl','de','fr','es','it','pt','nl','cs','uk'];
    const LANG_ROOT_MAP = { en: '/' };
    const THEME_KEY = 'qr-theme';
    const DEBOUNCE_MS = 150;
    const MAX_LOGO_BYTES = 500 * 1024;
    const ECC_MAP = { L: 'L', M: 'M', Q: 'Q', H: 'H' };

    /* ───── Lang detection ───── */
    function detectLang() {
        const path = location.pathname;
        const match = path.match(/^\/([a-z]{2})(\/|$)/);
        if (match && SUPPORTED_LANGS.includes(match[1])) return match[1];
        return 'en';
    }
    const LANG = detectLang();
    const T = (window.QR_I18N && window.QR_I18N[LANG]) || (window.QR_I18N && window.QR_I18N.en) || {};

    /* ───── State ───── */
    const state = {
        type: 'url',
        text: '',
        size: 320,
        ecc: 'M',
        fg: '#1e1b4b',
        bg: '#ffffff',
        margin: 4,
        logoDataUrl: null,
        logoSizePct: 20,
        lastMatrix: null,
        lastError: null,
    };

    /* ───── Utilities ───── */
    const $ = (s) => document.querySelector(s);
    const $$ = (s) => Array.from(document.querySelectorAll(s));

    function debounce(fn, ms) {
        let t = null;
        return function (...args) {
            clearTimeout(t);
            t = setTimeout(() => fn.apply(this, args), ms);
        };
    }

    function showToast(msg) {
        const el = $('#toast');
        if (!el) return;
        el.textContent = msg;
        el.classList.add('show');
        clearTimeout(showToast._t);
        showToast._t = setTimeout(() => el.classList.remove('show'), 2400);
    }

    function setError(msg) {
        state.lastError = msg;
        const el = $('#error-msg');
        if (el) el.textContent = msg || '';
        const input = $(`.form-panel.active .form-input, .form-panel.active .form-textarea`);
        if (input) {
            if (msg) input.setAttribute('aria-invalid', 'true');
            else input.removeAttribute('aria-invalid');
        }
    }

    /* ───── Payload builders ───── */
    function escWifi(s) { return String(s).replace(/([\\;,:"])/g, '\\$1'); }
    function escVCard(s) { return String(s).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;'); }
    function escIcs(s) { return String(s).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;'); }

    function isValidUrl(s) {
        try { const u = new URL(s); return ['http:','https:','ftp:','mailto:','tel:'].includes(u.protocol); }
        catch { return false; }
    }
    function isValidEmail(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s); }
    function isValidPhone(s) { return /^\+?[0-9 ()\-.]{3,}$/.test(s); }

    function toIcsDate(iso) {
        if (!iso) return null;
        const d = new Date(iso);
        if (isNaN(d.getTime())) return null;
        return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    }

    const builders = {
        text() {
            const v = $('#f-text').value.trim();
            if (!v) return { err: T.errors.empty };
            return { data: v };
        },
        url() {
            const v = $('#f-url').value.trim();
            if (!v) return { err: T.errors.empty };
            if (!isValidUrl(v)) return { err: T.errors.invalidUrl };
            return { data: v };
        },
        wifi() {
            const ssid = $('#f-wifi-ssid').value.trim();
            const pass = $('#f-wifi-pass').value;
            const enc = $('#f-wifi-enc').value;
            const hidden = $('#f-wifi-hidden').checked;
            if (!ssid) return { err: T.errors.ssidEmpty };
            const t = enc === 'nopass' ? 'nopass' : enc;
            const parts = [`WIFI:T:${t}`, `S:${escWifi(ssid)}`];
            if (enc !== 'nopass') parts.push(`P:${escWifi(pass)}`);
            if (hidden) parts.push('H:true');
            return { data: parts.join(';') + ';;' };
        },
        vcard() {
            const fn = $('#f-vc-firstname').value.trim();
            const ln = $('#f-vc-lastname').value.trim();
            const tel = $('#f-vc-phone').value.trim();
            const em = $('#f-vc-email').value.trim();
            const co = $('#f-vc-company').value.trim();
            const ad = $('#f-vc-address').value.trim();
            const ws = $('#f-vc-website').value.trim();
            if (!fn && !ln && !tel && !em) return { err: T.errors.empty };
            if (em && !isValidEmail(em)) return { err: T.errors.invalidEmail };
            if (tel && !isValidPhone(tel)) return { err: T.errors.invalidPhone };
            if (ws && !isValidUrl(ws)) return { err: T.errors.invalidUrl };
            const lines = ['BEGIN:VCARD','VERSION:3.0'];
            lines.push(`N:${escVCard(ln)};${escVCard(fn)};;;`);
            lines.push(`FN:${escVCard((fn + ' ' + ln).trim())}`);
            if (co) lines.push(`ORG:${escVCard(co)}`);
            if (tel) lines.push(`TEL;TYPE=CELL:${tel}`);
            if (em) lines.push(`EMAIL:${em}`);
            if (ad) lines.push(`ADR:;;${escVCard(ad)};;;;`);
            if (ws) lines.push(`URL:${ws}`);
            lines.push('END:VCARD');
            return { data: lines.join('\n') };
        },
        email() {
            const to = $('#f-em-to').value.trim();
            const subj = $('#f-em-subj').value.trim();
            const body = $('#f-em-body').value;
            if (!to) return { err: T.errors.empty };
            if (!isValidEmail(to)) return { err: T.errors.invalidEmail };
            const qs = [];
            if (subj) qs.push('subject=' + encodeURIComponent(subj));
            if (body) qs.push('body=' + encodeURIComponent(body));
            return { data: `mailto:${to}${qs.length ? '?' + qs.join('&') : ''}` };
        },
        sms() {
            const to = $('#f-sms-to').value.trim();
            const body = $('#f-sms-body').value;
            if (!to) return { err: T.errors.empty };
            if (!isValidPhone(to)) return { err: T.errors.invalidPhone };
            return { data: `SMSTO:${to}${body ? ':' + body : ''}` };
        },
        tel() {
            const v = $('#f-tel-num').value.trim();
            if (!v) return { err: T.errors.empty };
            if (!isValidPhone(v)) return { err: T.errors.invalidPhone };
            return { data: `tel:${v}` };
        },
        geo() {
            const lat = parseFloat($('#f-geo-lat').value);
            const lng = parseFloat($('#f-geo-lng').value);
            if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
                return { err: T.errors.invalidLatLng };
            }
            return { data: `geo:${lat},${lng}` };
        },
        event() {
            const title = $('#f-ev-title').value.trim();
            const start = toIcsDate($('#f-ev-start').value);
            const end = toIcsDate($('#f-ev-end').value);
            const loc = $('#f-ev-loc').value.trim();
            const desc = $('#f-ev-desc').value.trim();
            if (!title) return { err: T.errors.empty };
            if (!start || !end) return { err: T.errors.invalidDate };
            const lines = [
                'BEGIN:VEVENT',
                `SUMMARY:${escIcs(title)}`,
                `DTSTART:${start}`,
                `DTEND:${end}`,
            ];
            if (loc) lines.push(`LOCATION:${escIcs(loc)}`);
            if (desc) lines.push(`DESCRIPTION:${escIcs(desc)}`);
            lines.push('END:VEVENT');
            return { data: lines.join('\n') };
        },
    };

    /* ───── Rendering ───── */
    function renderQR() {
        const builder = builders[state.type];
        const result = builder ? builder() : { err: T.errors.empty };

        if (result.err) {
            setError(result.err);
            clearPreview();
            return;
        }
        setError('');
        state.text = result.data;

        let ecc = state.ecc;
        if (state.logoDataUrl && ecc !== 'H') {
            ecc = 'H';
        }

        try {
            const qr = window.qrcode(0, ECC_MAP[ecc]);
            qr.addData(state.text);
            qr.make();
            state.lastMatrix = qr;
            drawToCanvas(qr);
        } catch (e) {
            setError(T.errors.tooLong);
            clearPreview();
        }
    }

    function clearPreview() {
        const box = $('#preview-box');
        if (!box) return;
        box.classList.remove('has-qr');
        box.innerHTML = `<div class="preview-placeholder">${T.previewEmpty || ''}</div>`;
        $('#btn-png').disabled = true;
        $('#btn-svg').disabled = true;
        $('#btn-copy').disabled = true;
    }

    function drawToCanvas(qr) {
        const moduleCount = qr.getModuleCount();
        const margin = state.margin;
        const totalModules = moduleCount + margin * 2;
        const px = Math.max(200, Math.min(1024, state.size));
        const cell = Math.floor(px / totalModules);
        const canvasSize = cell * totalModules;

        const canvas = document.createElement('canvas');
        canvas.width = canvasSize;
        canvas.height = canvasSize;
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', 'QR code');
        const ctx = canvas.getContext('2d');

        ctx.fillStyle = state.bg;
        ctx.fillRect(0, 0, canvasSize, canvasSize);
        ctx.fillStyle = state.fg;
        for (let r = 0; r < moduleCount; r++) {
            for (let c = 0; c < moduleCount; c++) {
                if (qr.isDark(r, c)) {
                    ctx.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
                }
            }
        }

        if (state.logoDataUrl) {
            const img = new Image();
            img.onload = () => {
                const logoPct = state.logoSizePct / 100;
                const logoSize = Math.floor(canvasSize * logoPct);
                const lx = Math.floor((canvasSize - logoSize) / 2);
                const ly = Math.floor((canvasSize - logoSize) / 2);
                const padPx = Math.max(4, Math.floor(cell * 0.8));
                ctx.fillStyle = state.bg;
                ctx.fillRect(lx - padPx, ly - padPx, logoSize + padPx * 2, logoSize + padPx * 2);
                ctx.drawImage(img, lx, ly, logoSize, logoSize);
                mountCanvas(canvas);
            };
            img.onerror = () => mountCanvas(canvas);
            img.src = state.logoDataUrl;
        } else {
            mountCanvas(canvas);
        }
    }

    function mountCanvas(canvas) {
        const box = $('#preview-box');
        if (!box) return;
        box.innerHTML = '';
        box.classList.add('has-qr');
        box.appendChild(canvas);
        $('#btn-png').disabled = false;
        $('#btn-svg').disabled = false;
        $('#btn-copy').disabled = false;
    }

    /* ───── SVG builder ───── */
    function buildSvg() {
        const qr = state.lastMatrix;
        if (!qr) return null;
        const n = qr.getModuleCount();
        const m = state.margin;
        const total = n + m * 2;
        const cell = 10;
        const sz = total * cell;

        const rects = [];
        for (let r = 0; r < n; r++) {
            for (let c = 0; c < n; c++) {
                if (qr.isDark(r, c)) {
                    rects.push(`<rect x="${(c + m) * cell}" y="${(r + m) * cell}" width="${cell}" height="${cell}"/>`);
                }
            }
        }

        let logoSvg = '';
        if (state.logoDataUrl) {
            const logoSize = Math.floor(sz * (state.logoSizePct / 100));
            const lx = Math.floor((sz - logoSize) / 2);
            const padPx = Math.max(4, Math.floor(cell * 0.8));
            logoSvg = `<rect x="${lx - padPx}" y="${lx - padPx}" width="${logoSize + padPx * 2}" height="${logoSize + padPx * 2}" fill="${state.bg}"/>` +
                `<image x="${lx}" y="${lx}" width="${logoSize}" height="${logoSize}" href="${state.logoDataUrl}"/>`;
        }

        return `<?xml version="1.0" encoding="UTF-8"?>` +
            `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sz} ${sz}" width="${sz}" height="${sz}" shape-rendering="crispEdges">` +
            `<rect width="${sz}" height="${sz}" fill="${state.bg}"/>` +
            `<g fill="${state.fg}">${rects.join('')}</g>` +
            logoSvg +
            `</svg>`;
    }

    /* ───── Downloads ───── */
    function downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function downloadPng() {
        const canvas = $('#preview-box canvas');
        if (!canvas) return;
        canvas.toBlob((blob) => {
            if (!blob) return;
            downloadBlob(blob, `qr-${Date.now()}.png`);
            showToast(T.toasts.pngDownloaded);
        }, 'image/png');
    }

    function downloadSvg() {
        const svg = buildSvg();
        if (!svg) return;
        const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
        downloadBlob(blob, `qr-${Date.now()}.svg`);
        showToast(T.toasts.svgDownloaded);
    }

    async function copyImage() {
        const canvas = $('#preview-box canvas');
        if (!canvas) return;
        if (!navigator.clipboard || !window.ClipboardItem) {
            showToast(T.toasts.copyUnsupported);
            return;
        }
        try {
            const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
            if (!blob) throw new Error('no blob');
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            showToast(T.toasts.copied);
        } catch {
            showToast(T.toasts.copyFail);
        }
    }

    /* ───── Logo upload ───── */
    function handleLogoUpload(file) {
        if (!file) return;
        if (!/^image\/(png|svg\+xml|jpeg|jpg|webp)$/.test(file.type)) {
            setError(T.errors.logoInvalid);
            return;
        }
        if (file.size > MAX_LOGO_BYTES) {
            setError(T.errors.logoTooLarge);
            return;
        }
        const reader = new FileReader();
        reader.onload = (e) => {
            state.logoDataUrl = e.target.result;
            const prev = $('#logo-preview');
            if (prev) { prev.src = state.logoDataUrl; prev.hidden = false; }
            const removeBtn = $('#logo-remove');
            if (removeBtn) removeBtn.hidden = false;
            if (state.ecc !== 'H') {
                showToast(T.toasts.eccForced);
            }
            renderQR();
        };
        reader.readAsDataURL(file);
    }

    function removeLogo() {
        state.logoDataUrl = null;
        const prev = $('#logo-preview');
        if (prev) { prev.hidden = true; prev.src = ''; }
        const removeBtn = $('#logo-remove');
        if (removeBtn) removeBtn.hidden = true;
        const file = $('#logo-file');
        if (file) file.value = '';
        renderQR();
    }

    /* ───── Theme ───── */
    function applyTheme(theme) {
        document.documentElement.setAttribute('data-theme', theme);
        const btn = $('#theme-toggle');
        if (btn) btn.textContent = theme === 'dark' ? '☀️' : '🌙';
    }
    function initTheme() {
        let saved = null;
        try { saved = localStorage.getItem(THEME_KEY); } catch {}
        const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        const theme = saved || (prefersDark ? 'dark' : 'light');
        applyTheme(theme);
    }
    function toggleTheme() {
        const cur = document.documentElement.getAttribute('data-theme') || 'light';
        const next = cur === 'dark' ? 'light' : 'dark';
        applyTheme(next);
        try { localStorage.setItem(THEME_KEY, next); } catch {}
    }

    /* ───── Tabs ───── */
    function activateTab(type) {
        state.type = type;
        $$('.tab').forEach(t => {
            const on = t.dataset.type === type;
            t.setAttribute('aria-selected', on ? 'true' : 'false');
            t.tabIndex = on ? 0 : -1;
        });
        $$('.form-panel').forEach(p => {
            p.classList.toggle('active', p.dataset.type === type);
        });
        renderQR();
    }

    /* ───── Language dropdown ───── */
    function initLangDropdown() {
        const current = $('#lang-current');
        const dropdown = $('#lang-dropdown');
        if (!current || !dropdown) return;
        current.addEventListener('click', (e) => {
            e.stopPropagation();
            dropdown.classList.toggle('open');
            current.setAttribute('aria-expanded', dropdown.classList.contains('open') ? 'true' : 'false');
        });
        document.addEventListener('click', () => dropdown.classList.remove('open'));
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') dropdown.classList.remove('open');
        });
    }

    /* ───── i18n application ───── */
    function applyTranslations() {
        $$('[data-i18n]').forEach(el => {
            const path = el.dataset.i18n.split('.');
            let v = T;
            for (const k of path) { v = v && v[k]; }
            if (typeof v === 'string') el.textContent = v;
        });
        $$('[data-i18n-ph]').forEach(el => {
            const path = el.dataset.i18nPh.split('.');
            let v = T;
            for (const k of path) { v = v && v[k]; }
            if (typeof v === 'string') el.setAttribute('placeholder', v);
        });
        $$('[data-i18n-aria]').forEach(el => {
            const path = el.dataset.i18nAria.split('.');
            let v = T;
            for (const k of path) { v = v && v[k]; }
            if (typeof v === 'string') el.setAttribute('aria-label', v);
        });
    }

    /* ───── Init ───── */
    function init() {
        initTheme();
        applyTranslations();
        initLangDropdown();

        $('#theme-toggle')?.addEventListener('click', toggleTheme);

        $$('.tab').forEach(t => {
            t.addEventListener('click', () => activateTab(t.dataset.type));
            t.addEventListener('keydown', (e) => {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                e.preventDefault();
                const tabs = $$('.tab');
                const i = tabs.indexOf(t);
                const next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : (i - 1 + tabs.length) % tabs.length;
                tabs[next].focus();
                activateTab(tabs[next].dataset.type);
            });
        });

        const debounced = debounce(renderQR, DEBOUNCE_MS);
        $$('.form-panel input, .form-panel textarea, .form-panel select').forEach(i => {
            i.addEventListener('input', debounced);
            i.addEventListener('change', debounced);
        });

        const sizeRange = $('#ctrl-size');
        const sizeVal = $('#ctrl-size-val');
        sizeRange?.addEventListener('input', () => {
            state.size = parseInt(sizeRange.value, 10);
            if (sizeVal) sizeVal.textContent = state.size + ' px';
            debounced();
        });

        const marginRange = $('#ctrl-margin');
        const marginVal = $('#ctrl-margin-val');
        marginRange?.addEventListener('input', () => {
            state.margin = parseInt(marginRange.value, 10);
            if (marginVal) marginVal.textContent = state.margin;
            debounced();
        });

        $('#ctrl-ecc')?.addEventListener('change', (e) => {
            state.ecc = e.target.value;
            renderQR();
        });

        $('#ctrl-fg')?.addEventListener('input', (e) => {
            state.fg = e.target.value;
            const hex = $('#ctrl-fg-hex'); if (hex) hex.textContent = state.fg.toUpperCase();
            debounced();
        });
        $('#ctrl-bg')?.addEventListener('input', (e) => {
            state.bg = e.target.value;
            const hex = $('#ctrl-bg-hex'); if (hex) hex.textContent = state.bg.toUpperCase();
            debounced();
        });

        $('#logo-file')?.addEventListener('change', (e) => {
            handleLogoUpload(e.target.files && e.target.files[0]);
        });
        $('#logo-remove')?.addEventListener('click', removeLogo);
        const logoSize = $('#ctrl-logo-size');
        const logoSizeVal = $('#ctrl-logo-size-val');
        logoSize?.addEventListener('input', () => {
            state.logoSizePct = parseInt(logoSize.value, 10);
            if (logoSizeVal) logoSizeVal.textContent = state.logoSizePct + '%';
            debounced();
        });

        $('#btn-png')?.addEventListener('click', downloadPng);
        $('#btn-svg')?.addEventListener('click', downloadSvg);
        $('#btn-copy')?.addEventListener('click', copyImage);

        activateTab('url');

        if (window.QR_ANALYTICS && typeof window.QR_ANALYTICS.initConsent === 'function') {
            window.QR_ANALYTICS.initConsent(T.consent || {});
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    window.QR_APP = { render: renderQR, state };
})();
