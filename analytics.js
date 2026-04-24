/* ===== QR Code Generator — Analytics & Consent =====
   GA4 z opt-in consent (RODO/GDPR). Trackery ładują się DOPIERO po akceptacji.
   Użytkownik może odrzucić — wybór zapisany w localStorage. */
(function () {
    'use strict';

    const CONSENT_KEY = 'qr-cookie-consent';
    const GA4_MEASUREMENT_ID = '';

    function getConsent() {
        try { return localStorage.getItem(CONSENT_KEY); } catch { return null; }
    }
    function setConsent(v) {
        try { localStorage.setItem(CONSENT_KEY, v); } catch {}
    }

    function loadGA4() {
        if (!GA4_MEASUREMENT_ID) return;
        if (document.getElementById('ga4-script')) return;
        const s = document.createElement('script');
        s.id = 'ga4-script';
        s.async = true;
        s.src = `https://www.googletagmanager.com/gtag/js?id=${GA4_MEASUREMENT_ID}`;
        document.head.appendChild(s);
        window.dataLayer = window.dataLayer || [];
        function gtag(){ window.dataLayer.push(arguments); }
        window.gtag = gtag;
        gtag('js', new Date());
        gtag('config', GA4_MEASUREMENT_ID, { anonymize_ip: true });
    }

    function showBanner(texts) {
        if (document.getElementById('cookie-banner')) return;
        const banner = document.createElement('div');
        banner.id = 'cookie-banner';
        banner.setAttribute('role', 'dialog');
        banner.setAttribute('aria-live', 'polite');
        banner.setAttribute('aria-label', 'Cookie consent');

        const msgEl = document.createElement('div');
        msgEl.className = 'cookie-text';
        msgEl.textContent = texts.msg || 'This site uses cookies.';
        if (texts.learn) {
            const a = document.createElement('a');
            const prefix = location.pathname.startsWith('/') && location.pathname.length > 1 && /^\/[a-z]{2}\//.test(location.pathname)
                ? location.pathname.slice(0, 4)
                : '/';
            a.href = prefix + 'polityka-prywatnosci.html';
            a.textContent = ' ' + texts.learn;
            msgEl.appendChild(a);
        }

        const btns = document.createElement('div');
        btns.className = 'cookie-buttons';

        const reject = document.createElement('button');
        reject.type = 'button';
        reject.className = 'btn-secondary';
        reject.textContent = texts.reject || 'Reject';
        reject.addEventListener('click', () => {
            setConsent('denied');
            banner.remove();
        });

        const accept = document.createElement('button');
        accept.type = 'button';
        accept.className = 'btn-primary';
        accept.textContent = texts.accept || 'Accept';
        accept.addEventListener('click', () => {
            setConsent('granted');
            banner.remove();
            loadGA4();
        });

        btns.appendChild(reject);
        btns.appendChild(accept);
        banner.appendChild(msgEl);
        banner.appendChild(btns);
        document.body.appendChild(banner);
    }

    function initConsent(texts) {
        const status = getConsent();
        if (status === 'granted') {
            loadGA4();
        } else if (status === 'denied') {
            return;
        } else {
            showBanner(texts || {});
        }
    }

    window.QR_ANALYTICS = { initConsent, loadGA4, getConsent, setConsent };
})();
