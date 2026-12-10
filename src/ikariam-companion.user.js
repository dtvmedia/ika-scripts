// ==UserScript==
// @name           Ikariam Companion
// @name:de        Ikariam Companion
// @namespace      https://github.com/dtvmedia/ika-scripts
// @version        0.19.0
// @description    Quality-of-life add-on for Ikariam: city bar with resources, island and world map info, combat history, resource helper, data export for AI assistants and a touch-friendly mobile view.
// @description:de Komfort für Ikariam: Städteleiste mit Rohstoffen, Infos auf Insel und Weltkarte, Kampfhistorie, Rohstoff-Helfer, Datenexport für KI-Assistenten und eine Handy-Ansicht für Touch-Geräte.
// @author         Domi95, Blackbird
// @homepageURL    https://github.com/dtvmedia/ika-scripts
// @supportURL     https://github.com/dtvmedia/ika-scripts/issues
// @match          https://*.ikariam.gameforge.com/*
// @exclude        https://lobby.ikariam.gameforge.com/*
// @icon           https://www.google.com/s2/favicons?domain=ikariam.com
// @grant          none
// @updateURL      https://raw.githubusercontent.com/dtvmedia/ika-scripts/master/src/ikariam-companion.user.js
// @downloadURL    https://raw.githubusercontent.com/dtvmedia/ika-scripts/master/src/ikariam-companion.user.js
// ==/UserScript==

(function () {
    'use strict';

    const W = window;
    const LOG = '[Ikariam Companion]';
    let $ = null;

    // ------------------------------------------------------------------
    // Einstellungen
    // ------------------------------------------------------------------

    // Gruppe, Titel, Beschreibung
    const MODULES = {
        navigation: ['Städteleiste', 'Städteleiste anzeigen', 'Leiste unten links, Wechsel auch mit ← / →'],
        navResources: ['Städteleiste', 'Rohstoffe, Wein & Ausbau', 'Lagerstände, Weinvorrat mit Handelsrouten, laufende Ausbauten'],
        island: ['Insel & Weltkarte', 'Inselansicht', 'Stufe, Spieler, Allianz, Highscore, letzte Kämpfe, Verträge'],
        worldmap: ['Insel & Weltkarte', 'Weltkarte', 'Eigene & Allianz-Inseln hervorheben, leere abblenden, Reisezeit'],
        helper: ['Handel', 'Rohstoff-Helfer', 'Fehlende Baukosten und Wein aus anderen Städten holen – Transport bzw. Handelsroute wird vorausgefüllt geöffnet'],
        intel: ['Daten', 'Daten sammeln & KI-Export', 'Merkt sich Gebäude, Inseln und geöffnete Spielfenster; Export-Knopf ⧉ in der Städteleiste'],
        mobile: ['Handy', 'Handy-Ansicht', 'Eigene Oberfläche auf Touch-Handys: Kopfzeile mit Rohstoffen, Navigation unten, Gebäudeliste, Fenster bildschirmfüllend'],
        reports: ['Berichte', 'Kampfberichte', 'Letzte Kämpfe im Stadt-Popup; Kampfbericht mit allen Runden exportieren oder an ika-tools senden'],
    };

    // Farben der Allianz-Badges
    const RELATION = {
        own: { label: 'Eigene Allianz', color: '#3f7d1e' },
        ally: { label: 'Verbündet', color: '#7aa63a' },
        enemy: { label: 'Feind', color: '#a3261b' },
    };

    const DEFAULTS = {
        modules: Object.fromEntries(Object.keys(MODULES).map((k) => [k, true])),
        allies: '',          // Kürzel verbündeter Allianzen, kommagetrennt
        enemies: '',         // Kürzel verfeindeter Allianzen, kommagetrennt
        wineSupply: {},      // { cityId: Wein pro Tag per Handelsroute }
        navCollapsed: false,
    };

    const Settings = {
        data: null,

        load() {
            let stored = {};
            try {
                stored = JSON.parse(localStorage.getItem('ikeEnhancerSettings')) || {};
            } catch (e) {
                stored = {};
            }
            this.data = {
                ...DEFAULTS,
                ...stored,
                modules: { ...DEFAULTS.modules, ...(stored.modules || {}) },
            };
        },

        save() {
            localStorage.setItem('ikeEnhancerSettings', JSON.stringify(this.data));
        },

        enabled(module) {
            return !!this.data.modules[module];
        },

        tagList(value) {
            return String(value || '').split(/[\s,;]+/).map((t) => t.trim().toLowerCase()).filter(Boolean);
        },

        // Beziehung einer Stadt zur eigenen Allianz: 'own' | 'ally' | 'enemy' | null
        relation(city) {
            const own = String(W.ikariam?.model?.avatarAllyId || '0');
            if (own !== '0' && String(city.ownerAllyId || '0') === own) {
                return 'own';
            }
            const tag = String(city.ownerAllyTag || '').toLowerCase();
            if (!tag) {
                return null;
            }
            if (this.tagList(this.data.enemies).includes(tag)) {
                return 'enemy';
            }
            if (this.tagList(this.data.allies).includes(tag)) {
                return 'ally';
            }
            return null;
        },
    };

    // ------------------------------------------------------------------
    // Hilfsfunktionen
    // ------------------------------------------------------------------

    function debounce(fn, ms) {
        let t = null;
        return function () {
            clearTimeout(t);
            t = setTimeout(fn, ms);
        };
    }

    function isView(name) {
        const param = new URLSearchParams(location.search).get('view');
        return document.body.id === name || param === name || W.ikariam?.backgroundView?.id === name;
    }

    // Gold: Kopfleiste des Spiels (ganze Zahl im Text oder Tooltip), sonst Modell
    function goldNow() {
        const el = document.getElementById('js_GlobalMenu_gold');
        if (el) {
            const cands = [el.getAttribute('title'), el.getAttribute('data-value'), el.textContent];
            for (const c of cands) {
                if (!c || /[kKmM]\s*$/.test(c.trim())) continue;
                const d = c.replace(/[^\d]/g, '');
                if (d) return parseInt(d, 10);
            }
        }
        const m = W.ikariam?.model || {};
        return m.gold !== undefined ? Number(m.gold) : undefined;
    }

    function templateView() {
        try {
            return W.ikariam?.getTemplateData?.()?.view || null;
        } catch (e) {
            return null;
        }
    }

    // Rohstoffe: Reihenfolge = Index im Spiel (0 = Baumaterial, 1-4 = Luxusgüter)
    const RES = [
        { key: 'resource', name: 'wood', label: 'Baumaterial' },
        { key: '1', name: 'wine', label: 'Wein' },
        { key: '2', name: 'marble', label: 'Marmor' },
        { key: '3', name: 'glass', label: 'Kristallglas' },
        { key: '4', name: 'sulfur', label: 'Schwefel' },
    ];

    function iconUrl(name) {
        return location.origin + '/cdn/all/both/resources/icon_' + name + '.png';
    }

    // Original-Grafik des Spiels; bei Kristall gibt es zwei mögliche Dateinamen
    function gameIcon(name, size, title) {
        const img = $('<img class="ike-icon" alt="">').attr('src', iconUrl(name)).css({ width: size, height: size });
        if (title) {
            img.attr('title', title);
        }
        img.on('error', function () {
            if (name === 'glass' && !this.dataset.fallback) {
                this.dataset.fallback = '1';
                this.src = iconUrl('crystal');
            } else {
                this.style.visibility = 'hidden';
            }
        });
        return img;
    }

    function fmtNum(n) {
        n = Math.floor(n);
        if (n < 10000) {
            return n.toLocaleString('de-DE');
        }
        return (n / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + 'k';
    }

    // im Stil des Spiels: "45m", "1h 47m", "3T 08h"
    function fmtDuration(sec) {
        sec = Math.max(0, Math.round(sec));
        const d = Math.floor(sec / 86400);
        const h = Math.floor((sec % 86400) / 3600);
        const m = Math.floor((sec % 3600) / 60);
        if (d > 0) {
            return d + 'T ' + String(h).padStart(2, '0') + 'h';
        }
        if (h > 0) {
            return h + 'h ' + String(m).padStart(2, '0') + 'm';
        }
        return Math.max(1, m) + 'm';
    }

    // kurz fürs Inselschild: "45m", "2h", "3T"
    function fmtShort(sec) {
        if (sec < 3600) return Math.max(1, Math.floor(sec / 60)) + 'm';
        if (sec < 86400) return Math.floor(sec / 3600) + 'h';
        return Math.floor(sec / 86400) + 'T';
    }

    // Anzahl täglicher Lieferungen zur vollen Stunde `hour` zwischen t0 und t1 (ms)
    function deliveriesBetween(hour, t0, t1) {
        const d = new Date(t0);
        d.setMinutes(0, 0, 0);
        d.setHours(hour);
        if (d.getTime() <= t0) {
            d.setDate(d.getDate() + 1);
        }
        let n = 0;
        while (d.getTime() <= t1) {
            n++;
            d.setDate(d.getDate() + 1);
        }
        return n;
    }

    function nextDelivery(hour) {
        const d = new Date();
        d.setMinutes(0, 0, 0);
        d.setHours(hour);
        if (d.getTime() <= Date.now()) {
            d.setDate(d.getDate() + 1);
        }
        return d.getTime();
    }

    // Weinvorrat über die nächsten Tage durchspielen: gleichmäßiger Verbrauch,
    // Lieferungen per Handelsroute zur jeweiligen Uhrzeit.
    // Ergebnis: Zeiträume ohne Wein [{ from, to }] (ms; to = null, wenn keine Lieferung mehr kommt)
    function simulateWine(stock, netPerHour, routes, horizonHours = 7 * 24) {
        const now = Date.now();
        const end = now + horizonHours * 3600000;
        const events = [];
        routes.forEach((r) => {
            for (let t = nextDelivery(r.hour); t <= end; t += 86400000) {
                events.push({ t, amount: r.amount });
            }
        });
        events.sort((a, b) => a.t - b.t);

        const ratePerMs = netPerHour / 3600000;
        const gaps = [];
        let cur = stock;
        let t = now;

        const advance = (until) => {
            if (ratePerMs > 0) {
                if (cur <= 0) {
                    if (!gaps.length || gaps[gaps.length - 1].to !== null) {
                        gaps.push({ from: t, to: null });
                    }
                } else if (t + cur / ratePerMs <= until) {
                    gaps.push({ from: t + cur / ratePerMs, to: null });
                    cur = 0;
                } else {
                    cur -= ratePerMs * (until - t);
                }
            } else {
                cur -= ratePerMs * (until - t);
            }
            t = until;
        };

        events.forEach((ev) => {
            advance(ev.t);
            cur = Math.max(0, cur + ev.amount);
            const open = gaps[gaps.length - 1];
            if (open && open.to === null && cur > 0) {
                open.to = ev.t;
            }
        });
        advance(end);
        return gaps;
    }

    // Automatische Handelsrouten: werden beim Öffnen von Hafen → Handelsroute ausgelesen
    const TradeRoutes = {
        key: 'ikeTradeRoutes',
        list: [],

        load() {
            try {
                this.list = JSON.parse(localStorage.getItem(this.key)) || [];
            } catch (e) {
                this.list = [];
            }
        },

        // gibt true zurück, wenn sich die Routen geändert haben
        scan() {
            const forms = $('#tradeRouteBox form[id^="tradeRouteForm"]');
            if (forms.length === 0) {
                return false;
            }
            // gespeicherte Werte (Attribute), nicht ungespeicherte Eingaben
            const selected = (form, name) => {
                const opt = form.find('select[name="' + name + '"] option[selected]');
                return opt.length ? parseInt(opt.attr('value'), 10) : NaN;
            };
            const list = [];
            forms.each(function () {
                const f = $(this);
                const route = {
                    from: selected(f, 'city1Id'),
                    to: selected(f, 'city2Id'),
                    good: selected(f, 'tradegood'),
                    hour: selected(f, 'time'),
                    amount: parseInt(f.find('input[name="number"]').attr('value'), 10) || 0,
                    active: f.find('.status .green').length > 0,
                };
                if (route.from > 0 && route.to > 0 && route.amount > 0 && route.good >= 0 && route.hour >= 0) {
                    list.push(route);
                }
            });
            if (JSON.stringify(list) === JSON.stringify(this.list)) {
                return false;
            }
            this.list = list;
            localStorage.setItem(this.key, JSON.stringify(list));
            console.log(LOG, 'Handelsrouten erkannt', list);
            return true;
        },

        // aktive Routen einer Stadt für ein Gut
        forCity(cityId, good) {
            const id = Number(cityId);
            const active = this.list.filter((r) => r.active && r.good === good);
            return {
                in: active.filter((r) => r.to === id),
                out: active.filter((r) => r.from === id),
            };
        },
    };

    // Eigene Allianz (Kürzel + Name) aus Botschaft → Reiter "Allianz"
    const OwnAlly = {
        key: 'ikeOwnAlly',
        get() {
            try {
                return JSON.parse(localStorage.getItem(this.key)) || null;
            } catch (e) {
                return null;
            }
        },
        scan() {
            const row = $('#embassy .contentBox01h table.table01 tr').first();
            const m = row.find('td').first().text().trim().match(/^\[(.+)\]:?$/);
            if (!m) {
                return;
            }
            const ally = { tag: m[1], name: row.find('td').eq(1).text().trim(), id: String(W.ikariam?.model?.avatarAllyId || '') };
            if (JSON.stringify(ally) !== JSON.stringify(this.get())) {
                localStorage.setItem(this.key, JSON.stringify(ally));
            }
        },
    };

    // Rohstoffstand je eigener Stadt: wird beim Besuch der Stadt gespeichert
    // und bis zur Gegenwart hochgerechnet (Produktion und Weinverbrauch).
    const CityStore = {
        key: 'ikeCityData',
        data: {},

        load() {
            try {
                this.data = JSON.parse(localStorage.getItem(this.key)) || {};
            } catch (e) {
                this.data = {};
            }
        },

        save() {
            localStorage.setItem(this.key, JSON.stringify(this.data));
        },

        // gibt true zurück, wenn sich etwas geändert hat
        snapshot() {
            const m = W.ikariam?.model;
            const rel = m?.relatedCityData;
            const sel = rel && rel[rel.selectedCity];
            if (!sel || sel.relationship !== 'ownCity' || m.isOwnCity === false) {
                return false;
            }
            const cur = m.currentResources;
            const max = m.maxResourcesWithModifier || m.maxResources;
            if (!cur || !max) {
                return false;
            }

            const snap = {
                t: Date.now(),
                res: RES.map((r) => Number(cur[r.key]) || 0),
                max: RES.map((r) => Number(max[r.key]) || 0),
                woodProd: Number(m.resourceProduction) || 0,
                tgProd: Number(m.tradegoodProduction) || 0,
                tg: parseInt(m.producedTradegood, 10) || 0,
                wineSpend: Number(m.wineSpendings) || 0,
            };

            const old = this.data[sel.id];
            if (old && JSON.stringify([old.res, old.max, old.wineSpend]) === JSON.stringify([snap.res, snap.max, snap.wineSpend])
                && snap.t - old.t < 5 * 60000) {
                return false;
            }
            this.data[sel.id] = snap;
            this.save();
            return true;
        },

        current(cityId) {
            const s = this.data[cityId];
            if (!s) {
                return null;
            }
            const now = Date.now();
            const dt = (now - s.t) / 1000;
            const routes = RES.map((r, i) => TradeRoutes.forCity(cityId, i));

            const res = s.res.map((v, i) => {
                let x = v;
                if (i === 0) x += s.woodProd * dt;
                if (i === s.tg) x += s.tgProd * dt;
                if (i === 1) x -= s.wineSpend * dt / 3600;
                // Lieferungen per Handelsroute, die seit dem letzten Besuch fällig waren
                routes[i].in.forEach((r) => { x += r.amount * deliveriesBetween(r.hour, s.t, now); });
                routes[i].out.forEach((r) => { x -= r.amount * deliveriesBetween(r.hour, s.t, now); });
                return Math.max(0, s.max[i] ? Math.min(s.max[i], x) : x);
            });

            const perHour = s.res.map((v, i) => {
                let p = 0;
                if (i === 0) p += s.woodProd * 3600;
                if (i === s.tg) p += s.tgProd * 3600;
                if (i === 1) p -= s.wineSpend;
                return p;
            });

            const sum = (list) => list.reduce((a, r) => a + r.amount, 0);
            const wineIn = sum(routes[1].in);
            const wineOut = sum(routes[1].out);
            const manual = Number((Settings.data.wineSupply || {})[cityId]) || 0;
            const wineNetPerHour = s.wineSpend - (s.tg === 1 ? s.tgProd * 3600 : 0);
            const netWithSupply = wineNetPerHour - (wineIn + manual - wineOut) / 24;
            const nextIn = routes[1].in.map((r) => nextDelivery(r.hour)).sort((a, b) => a - b)[0] || null;

            return {
                res,
                perHour,
                routes,
                max: s.max,
                tg: s.tg,
                // ohne jede Lieferung: wie lange reicht der Vorrat
                wineHours: wineNetPerHour > 0 ? res[1] / wineNetPerHour : Infinity,
                // mit Handelsrouten und weiteren Lieferungen (Durchschnitt pro Tag)
                wineHoursSupplied: netWithSupply > 0 ? res[1] / netWithSupply : Infinity,
                wineSpendPerDay: wineNetPerHour * 24,
                wineIn,
                wineOut,
                manual,
                nextWineDelivery: nextIn,
                age: dt,
            };
        },
    };

    // Ausbau-Fertigstellungen aller Städte: { Stadtname: [timestamp, ...] }
    function buildQueue() {
        const now = Date.now() / 1000;
        const map = {};
        (W.ikariam?.model?.queueETA || []).forEach((e) => {
            if (e && e.timestamp > now) {
                (map[e.cityName] = map[e.cityName] || []).push(e.timestamp);
            }
        });
        Object.values(map).forEach((list) => list.sort((a, b) => a - b));
        return map;
    }

    function clock(ts) {
        const d = new Date(ts * 1000);
        const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        if (d.toDateString() === new Date().toDateString()) {
            return 'heute ' + time + ' Uhr';
        }
        if (d.toDateString() === tomorrow.toDateString()) {
            return 'morgen ' + time + ' Uhr';
        }
        return d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }) + ' ' + time + ' Uhr';
    }

    // Tooltip im Stil des Spiels statt Browser-Tooltip.
    // spec = { title, icon, rows: [ [Bezeichnung, Wert, Klasse], '-', {text, cls} ] }
    const Tip = {
        el: null,

        init() {
            this.el = $('<div class="ike-tooltip">').hide().appendTo('body');
            $(document)
                .on('mouseenter', '.ike-tip', (e) => this.show(e.currentTarget, e))
                .on('mousemove', '.ike-tip', (e) => this.move(e))
                .on('mouseleave', '.ike-tip', (e) => {
                    const parent = $(e.relatedTarget).closest('.ike-tip');
                    if (parent.length) {
                        this.show(parent[0], e);
                    } else {
                        this.hide();
                    }
                });
        },

        attach(el, spec) {
            return $(el).addClass('ike-tip').data('ike-tip', spec).removeAttr('title');
        },

        hide() {
            if (this.el) {
                this.el.hide();
            }
        },

        render(spec) {
            const box = $('<div>');
            if (spec.title) {
                const h = $('<h4>').text(spec.title);
                if (spec.icon) {
                    h.prepend(gameIcon(spec.icon, 16));
                }
                box.append(h);
            }
            const table = $('<table>');
            (spec.rows || []).forEach((r) => {
                if (r === '-') {
                    table.append('<tr class="sep"><td colspan="2"></td></tr>');
                } else if (typeof r === 'string' || r.text) {
                    const tr = $('<tr><td colspan="2" class="note"></td></tr>');
                    tr.find('td').text(r.text || r).addClass(r.cls || '');
                    table.append(tr);
                } else {
                    const tr = $('<tr><td class="l"></td><td class="v"></td></tr>');
                    tr.find('.l').text(r[0]);
                    tr.find('.v').text(r[1]).addClass(r[2] || '');
                    table.append(tr);
                }
            });
            return box.append(table);
        },

        show(target, e) {
            const spec = $(target).data('ike-tip');
            if (!spec || !this.el) {
                return;
            }
            this.el.empty().append(this.render(spec)).show();
            this.move(e);
        },

        move(e) {
            if (!this.el || !this.el.is(':visible')) {
                return;
            }
            const w = this.el.outerWidth();
            const h = this.el.outerHeight();
            let x = e.clientX + 14;
            let y = e.clientY + 16;
            if (x + w > window.innerWidth - 4) x = e.clientX - w - 10;
            if (y + h > window.innerHeight - 4) y = e.clientY - h - 10;
            this.el.css({ left: Math.max(4, x), top: Math.max(4, y) });
        },
    };

    // ------------------------------------------------------------------
    // Styles
    // ------------------------------------------------------------------

    function addStyles() {
        const css = `
/* ---- Städteleiste ---- */
.ike-nav { position: fixed; left: 0; bottom: 0; z-index: 99990; min-width: 190px; max-height: 70vh;
    display: flex; flex-direction: column; overflow: hidden; user-select: none;
    background: linear-gradient(#fbf3dc, #efdcae); border: 1px solid #b98b45; border-left: 0; border-radius: 0 6px 0 0;
    box-shadow: 2px -1px 6px rgba(60, 35, 5, .35); font: 11px Arial, Helvetica, sans-serif; color: #542c0f; }
.ike-nav-head { display: flex; align-items: center; gap: 2px; padding: 4px 6px;
    background: linear-gradient(#c79a55, #a5732f); color: #fff8e6; font-weight: bold; font-size: 12px;
    text-shadow: 0 1px 1px rgba(0, 0, 0, .4); }
.ike-nav-head .ike-title { flex: 1; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ike-nav-head button { background: none; border: 0; color: inherit; cursor: pointer; font: bold 14px/1 Arial, sans-serif;
    padding: 1px 4px; border-radius: 3px; }
.ike-nav-head button:hover { background: rgba(255, 255, 255, .18); }
.ike-nav-list { overflow-y: auto; }
.ike-nav-city { padding: 4px 9px 5px; cursor: pointer; border-bottom: 1px solid rgba(185, 139, 69, .3); }
.ike-nav-city:last-child { border-bottom: 0; }
.ike-nav-city:hover { background: rgba(185, 139, 69, .18); }
.ike-nav-city.active { background: #e9d3a1; box-shadow: inset 3px 0 0 #8a5a1c; }
.ike-row { display: flex; align-items: center; gap: 5px; white-space: nowrap; }
.ike-row + .ike-row { margin-top: 3px; }
.ike-name { font-weight: bold; font-size: 12px; }
.ike-build { margin-left: auto; padding-left: 10px; display: flex; align-items: center; gap: 2px; }
.ike-build.idle { color: #a3261b; font-style: italic; }
.ike-res { display: inline-flex; align-items: center; gap: 2px; min-width: 44px; }
.ike-res.warn { color: #b8620d; font-weight: bold; }
.ike-res.full { color: #a3261b; font-weight: bold; }
.ike-res.critical { color: #fff; background: #a3261b; border-radius: 7px; padding: 0 5px 0 2px;
    animation: ike-pulse 1.2s ease-in-out infinite; }
@keyframes ike-pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(163, 38, 27, .7); } 50% { box-shadow: 0 0 0 4px rgba(163, 38, 27, 0); } }
.ike-nav-city.ike-critical { background: rgba(163, 38, 27, .14); box-shadow: inset 3px 0 0 #a3261b; }
.ike-nav.has-critical .ike-nav-head { background: linear-gradient(#c0503a, #962c1d); }

.ike-nav-stats { display: flex; gap: 10px; padding: 3px 9px; border-bottom: 1px solid rgba(185, 139, 69, .45);
    background: rgba(255, 255, 255, .25); white-space: nowrap; }
.ike-res.ike-clickable { cursor: pointer; border-radius: 7px; }
.ike-res.ike-clickable:hover { background: rgba(140, 90, 30, .18); }


/* ---- Handy-Ansicht ---- */
html.ike-mobile, body.ike-mobile { width: 100vw !important; min-width: 0 !important; max-width: 100vw !important;
    height: 100% !important; overflow: hidden !important; -webkit-text-size-adjust: 100%; }
/* breite Spiel-Leisten weg – sie würden die Seite auf 1024 px aufziehen */
body.ike-mobile #header, body.ike-mobile #breadcrumbs, body.ike-mobile #bottomBarWrapper, body.ike-mobile #eventDiv,
body.ike-mobile #serverTimeTouch, body.ike-mobile #footer, body.ike-mobile .accesshint { display: none !important; }
body.ike-mobile #container { width: 100vw !important; min-width: 0 !important; max-width: 100vw !important;
    height: 100% !important; overflow: hidden !important; }
body.ike-mobile #worldview { position: fixed !important; top: var(--ike-m-top, 70px) !important; bottom: 58px !important; left: 0 !important;
    width: 100vw !important; min-width: 0 !important; height: auto !important; overflow: hidden !important; }
body.ike-mobile #scrollcover { min-width: 0 !important; }
body.ike-mobile #popupMessage, body.ike-mobile #multiPopup { max-width: 100vw !important; left: 0 !important; }
body.ike-mobile .ike-nav, body.ike-mobile .ike-gear-fallback { display: none !important; }
body.ike-mobile .ike-tooltip:not(.ike-pop) { display: none !important; }
.ike-m-top, .ike-m-nav { position: fixed; left: 0; right: 0; z-index: 99997; font: 14px Arial, Helvetica, sans-serif; color: #542c0f;
    background: linear-gradient(#fbf3dc, #efdcae); }
.ike-m-top { top: 0; border-bottom: 1px solid #b98b45; box-shadow: 0 2px 6px rgba(60, 35, 5, .35); }
.ike-m-city { display: flex; align-items: stretch; height: 40px;
    background: linear-gradient(#c79a55, #a5732f); color: #fff8e6; text-shadow: 0 1px 1px rgba(0, 0, 0, .4); }
.ike-m-top.has-critical .ike-m-city { background: linear-gradient(#c0503a, #962c1d); }
.ike-m-city button { background: none; border: 0; color: inherit; font: bold 22px/1 Arial, sans-serif; min-width: 44px; }
.ike-m-city .ike-m-name { flex: 1; font-size: 16px; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ike-m-city .ike-m-close { display: none; font-size: 18px; background: rgba(0, 0, 0, .18); }
.ike-m-res { display: flex; justify-content: space-between; gap: 4px; padding: 5px 8px; white-space: nowrap; overflow-x: auto; }
.ike-m-chip { display: inline-flex; align-items: center; gap: 3px; font-weight: bold; font-size: 13px; padding: 1px 4px; border-radius: 9px; }
.ike-m-chip.full { color: #a3261b; }
.ike-m-chip.critical { color: #fff; background: #a3261b; animation: ike-pulse 1.2s ease-in-out infinite; }
.ike-m-nav { bottom: 0; display: flex; height: 58px; border-top: 1px solid #b98b45; box-shadow: 0 -2px 6px rgba(60, 35, 5, .3);
    padding-bottom: env(safe-area-inset-bottom); }
.ike-m-nav button { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
    background: none; border: 0; border-right: 1px solid rgba(185, 139, 69, .35); color: #542c0f; font: bold 11px Arial, sans-serif; }
.ike-m-nav button:last-child { border-right: 0; }
.ike-m-nav button:active { background: rgba(140, 90, 30, .18); }
.ike-m-nav button { position: relative; }
.ike-m-nav button[data-state=active]::after, .ike-m-nav button[data-state=alert]::after { content: ''; position: absolute; top: 6px; right: 22%;
    width: 10px; height: 10px; border-radius: 50%; background: #e0a93a; box-shadow: 0 0 0 2px #fbf3dc; }
.ike-m-nav button[data-state=alert]::after { background: #c0281b; animation: ike-pulse 1.2s ease-in-out infinite; }
.ike-m-row[data-state=alert] { box-shadow: inset 4px 0 0 #c0281b; }
.ike-m-row[data-state=active] { box-shadow: inset 4px 0 0 #e0a93a; }
body.ike-mobile #worldview { touch-action: none; }
body.ike-mobile #worldmap { will-change: transform; }
.ike-m-nav b { font-size: 22px; line-height: 1; font-weight: normal; }
.ike-m-backdrop { position: fixed; inset: 0; z-index: 99998; background: rgba(40, 20, 0, .45); display: flex; align-items: flex-end; }
.ike-m-sheet { width: 100%; max-height: 82vh; display: flex; flex-direction: column; background: #fbf3dc;
    border-radius: 12px 12px 0 0; box-shadow: 0 -4px 16px rgba(0, 0, 0, .4); font: 14px Arial, Helvetica, sans-serif; color: #542c0f; }
.ike-m-sheet-head { display: flex; align-items: center; padding: 0 0 0 14px; height: 46px; border-bottom: 1px solid #c9a26a;
    background: linear-gradient(#c79a55, #a5732f); color: #fff8e6; font-weight: bold; font-size: 16px; border-radius: 12px 12px 0 0; }
.ike-m-sheet-head span { flex: 1; }
.ike-m-sheet-head button { width: 48px; height: 46px; background: none; border: 0; color: inherit; font-size: 20px; }
.ike-m-sheet-body { overflow-y: auto; padding-bottom: env(safe-area-inset-bottom); }
.ike-m-cities .ike-nav-city { padding: 10px 12px; font-size: 13px; }
.ike-m-cities .ike-name { font-size: 15px; }
.ike-m-cities .ike-row { flex-wrap: wrap; row-gap: 6px; }
.ike-m-cities .ike-res { min-width: 60px; font-size: 13px; padding: 2px 4px; }
.ike-m-list { display: flex; flex-direction: column; }
.ike-m-row { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 12px 14px; text-align: left;
    background: none; border: 0; border-bottom: 1px solid rgba(185, 139, 69, .35); color: #542c0f; font: 15px Arial, sans-serif; }
.ike-m-row:active { background: rgba(140, 90, 30, .15); }
.ike-m-row.busy { box-shadow: inset 4px 0 0 #3f7d1e; }
.ike-m-row-main { font-weight: bold; }
.ike-m-row-sub { font-size: 12px; color: #7a5530; }
.ike-m-empty { padding: 16px; font-style: italic; color: #7a5530; }
body.ike-mobile .ike-pop { max-width: calc(100vw - 16px); font-size: 13px; }
body.ike-mobile .ike-action { padding: 9px 10px; font-size: 13px; }
/* Hauptinhalt eines Spielfensters: bildschirmfüllend, nativ scrollbar */
body.ike-mobile .mainContentBox { position: fixed !important; left: 0 !important; right: 0 !important; top: var(--ike-m-top, 70px) !important;
    bottom: 58px !important; width: 100vw !important; height: auto !important; max-width: none !important; margin: 0 !important;
    z-index: 99996 !important; display: flex !important; flex-direction: column; background: #fdf7dd; }
body.ike-mobile .mainContentBox > h3, body.ike-mobile .mainContentBox .hd { flex: none; width: auto !important; }
body.ike-mobile .mainContentBox .mainContentScroll { flex: 1; width: auto !important; height: auto !important; max-height: none !important;
    overflow-y: auto !important; overflow-x: auto !important; -webkit-overflow-scrolling: touch; }
body.ike-mobile .mainContentBox .mainContent { position: static !important; top: 0 !important; left: 0 !important;
    height: auto !important; margin: 0 !important; }
/* Spielkästen haben feste Breiten (~680 px): auf Fensterbreite bringen, rechte Spalte unter die linke */
body.ike-mobile .mainContentBox .mainContent { box-sizing: border-box !important; }
body.ike-mobile .mainContent .contentBox01h, body.ike-mobile .mainContent .contentBox01h > .header,
body.ike-mobile .mainContent .contentBox01h > .content, body.ike-mobile .mainContent .contentBox01h > .footer,
body.ike-mobile .mainContent .buildingDescription { width: auto !important; max-width: 100%; box-sizing: border-box;
    margin-left: 0 !important; margin-right: 0 !important; }
body.ike-mobile .mainContent .content_left { float: none !important; width: auto !important; }
body.ike-mobile .mainContent .content_right { float: none !important; clear: both; width: auto !important; display: flex !important;
    flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px 14px; padding: 6px 0 10px !important; }
body.ike-mobile .mainContent .content_right > * { float: none !important; margin: 0 !important; flex: none; }
/* Schieberegler mittig unter Bild und Text, Pfeile bleiben im Kasten */
body.ike-mobile .mainContent .content_left .sliderinput { clear: both; margin: 8px auto !important; }
/* Fensterkopf schlanker; Schließen übernimmt das ✕ oben in der Leiste */
body.ike-mobile .mainContentBox > .mainHeader { height: auto !important; min-height: 0 !important; padding: 0 !important; }
body.ike-mobile .mainContentBox > .mainHeader h3 { height: auto !important; line-height: 34px !important; padding: 0 !important; margin: 0 !important; font-size: 17px !important; }
body.ike-mobile .mainContentBox > .mainHeader .close { display: none !important; }
/* Inhalt nicht abschneiden: was nach dem Einpassen noch breiter ist, lässt sich seitlich schieben */
body.ike-mobile .mainContentBox .mainContent { overflow: visible !important; }
/* Reiter nebeneinander, gleich breit */
body.ike-mobile .mainContent ul.tabmenu { display: flex !important; width: auto !important; max-width: 100%; }
body.ike-mobile .mainContent ul.tabmenu > li { float: none !important; flex: 1 1 0; width: auto !important; min-width: 0;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
body.ike-mobile .mainContentBox .scroll_area, body.ike-mobile .mainContentBox .scroll_disabled,
body.ike-mobile .mainContentBox [class*="scrollbar"] { display: none !important; }
/* Seitenleiste: Schublade über der Navigation, eingeklappt nur der Griff */
body.ike-mobile #sidebar { position: fixed !important; left: 0 !important; right: 0 !important; top: auto !important; bottom: 58px !important;
    width: 100vw !important; height: auto !important; max-height: 72vh; overflow: hidden; z-index: 99997 !important;
    box-sizing: border-box; background: #f3e3bb; border-top: 1px solid #b98b45;
    box-shadow: 0 -3px 10px rgba(60, 35, 5, .35); transform: translateY(calc(100% - 34px)); transition: transform .2s ease; }
body.ike-mobile .ike-m-grip { position: sticky; top: 0; z-index: 5; height: 34px; line-height: 34px; text-align: center;
    font: bold 13px Arial, sans-serif; color: #fff8e6; background: linear-gradient(#c79a55, #a5732f);
    text-shadow: 0 1px 1px rgba(0, 0, 0, .4); cursor: pointer; }
body.ike-mobile .ike-m-grip .c, body.ike-mobile.ike-sb-open .ike-m-grip .o { display: none; }
body.ike-mobile.ike-sb-open .ike-m-grip .c { display: inline; }
body.ike-mobile.ike-sb-open #sidebar { transform: none; overflow-y: auto; }
/* Kästen der Seitenleiste untereinander statt übereinander */
body.ike-mobile #sidebarWidget, body.ike-mobile #sidebarWidget > li, body.ike-mobile #sidebar .accordionContent {
    position: static !important; height: auto !important; max-height: none !important; top: auto !important; }
body.ike-mobile #sidebarWidget > li { margin-bottom: 4px !important; overflow: visible !important; }
body.ike-mobile:not(.ike-has-sb) #sidebar { display: none !important; }
body.ike-mobile #sidebar, body.ike-mobile #sidebarWidget, body.ike-mobile #sidebar .accordionContent { width: auto !important; max-width: 100vw; }
body.ike-mobile #sidebarWidget { margin: 0 !important; padding: 4px 6px 8px !important; }
/* Kästen der Seitenleiste: Spielgrafiken sind für ~230 px gemacht – auf voller Breite schlicht zeichnen */
body.ike-mobile #sidebarWidget { background: none !important; }
body.ike-mobile #sidebar .accordionTitle { height: auto !important; min-height: 0 !important; padding: 7px 10px !important; margin: 0 !important;
    box-sizing: border-box; background: linear-gradient(#e7c48a, #cfa05c) !important; border: 1px solid #b98b45; border-radius: 4px 4px 0 0;
    font: bold 13px Arial, sans-serif !important; color: #542c0f !important; line-height: 18px !important; }
body.ike-mobile #sidebar .accordionTitle .indicator { display: none !important; }
body.ike-mobile #sidebar .accordionContent { overflow: visible !important; background: #fdf7dd !important; border: 1px solid #d2b27a;
    border-top: 0; border-radius: 0 0 4px 4px; padding: 6px 4px !important; margin: 0 !important; box-sizing: border-box; }
body.ike-mobile #sidebar .accordionContent .dynamic { width: auto !important; margin: 0 !important; padding: 0 !important; background: none !important; }
body.ike-mobile #sidebar table.cityinfo { width: 100% !important; }
/* Aktionen als Raster: Symbol oben, Text darunter, nichts überlappt */
body.ike-mobile #sidebar ul.cityactions { display: grid !important; grid-template-columns: repeat(4, 1fr); row-gap: 8px;
    height: auto !important; width: auto !important; margin: 0 !important; padding: 2px 0 6px !important; }
body.ike-mobile #sidebar ul.cityactions > li { float: none !important; position: relative; justify-self: center; list-style: none;
    margin: 0 0 30px !important; }
body.ike-mobile #sidebar ul.cityactions > li > a { white-space: normal; text-align: center; }
body.ike-mobile .ike-modal { max-width: 100vw; }

/* ---- Tooltip im Spielstil ---- */
.ike-tooltip { position: fixed; z-index: 100001; pointer-events: none; min-width: 150px; max-width: 300px;
    padding: 6px 9px 7px; background: #fdf7dd; border: 1px solid #b98b45; border-radius: 4px;
    box-shadow: 0 3px 12px rgba(40, 20, 0, .4); font: 11px/1.35 Arial, Helvetica, sans-serif; color: #542c0f; }
.ike-tooltip h4 { display: flex; align-items: center; gap: 5px; margin: 0 0 4px; padding-bottom: 4px;
    border-bottom: 1px solid #e0c99a; font-size: 12px; font-weight: bold; }
.ike-tooltip table { width: 100%; border-collapse: collapse; }
.ike-tooltip td { padding: 1px 0; vertical-align: top; }
.ike-tooltip td.v { padding-left: 14px; text-align: right; font-weight: bold; white-space: nowrap; }
.ike-tooltip td.note { padding-top: 3px; font-style: italic; }
.ike-tooltip tr.sep td { padding: 0; height: 5px; border-bottom: 1px solid #CCA569; }
.ike-tooltip tr.sep + tr td { padding-top: 4px; }
.ike-tooltip .good { color: #2f6d12; }
.ike-tooltip .warn { color: #b8620d; }
.ike-tooltip .bad { color: #a3261b; font-weight: bold; }
.ike-tooltip .ike-click-hint { color: #8a6a45; font-size: 10px; }
.ike-pop { pointer-events: auto; z-index: 100002; max-width: 340px; padding-right: 20px; }
.ike-pop-close { position: absolute; top: 3px; right: 6px; color: #8a5a1c; font: bold 15px/1 Arial, sans-serif; text-decoration: none; }
.ike-actions { margin-top: 6px; }
.ike-action-group { margin: 6px 0 2px; padding-top: 4px; border-top: 1px solid #CCA569; font-weight: bold; color: #7a5530; }
.ike-action { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin: 2px 0; padding: 3px 6px;
    background: #f6e7c1; border: 1px solid #c9a26a; border-radius: 3px; color: #542c0f; text-decoration: none; cursor: pointer; }
.ike-action:hover { background: #ecd29c; border-color: #9a6b2a; }
.ike-action span { font-weight: bold; }
.ike-action small { flex-basis: 100%; color: #7a5530; font-size: 10px; }
.ike-buildhelp { margin: 6px 4px 4px; padding: 5px 7px; background: #fdf7dd; border: 1px solid #c9a26a; border-radius: 4px;
    font: 11px/1.35 Arial, Helvetica, sans-serif; color: #542c0f; text-align: left; }
.ike-buildhelp .ike-bh-need { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 3px; }
.ike-buildhelp .ike-res { color: #a3261b; font-weight: bold; }
li.ike-missing { cursor: help; }
.ike-prefilled { background: #fff3c4 !important; box-shadow: 0 0 0 2px #e0a93a !important; }
form.ike-route-hit { outline: 3px solid #e0a93a; outline-offset: 2px; background: #fff3c4; }
.ike-modal-body.ike-export-body { height: auto; padding: 8px 14px; }
.ike-export-text { width: 100%; height: 52vh; margin-top: 6px; box-sizing: border-box; resize: vertical;
    font: 11px/1.4 Consolas, 'DejaVu Sans Mono', monospace; color: #3b2006; background: #fffbea; border: 1px solid #c9a26a; }
.ike-nodata { color: #8a6a45; font-style: italic; }
.ike-icon { vertical-align: middle; object-fit: contain; flex: none; }
.ike-nav-hint { padding: 2px 0 4px; text-align: center; font-size: 10px; color: #8a6a45;
    border-top: 1px solid rgba(185, 139, 69, .35); }
.ike-nav.collapsed .ike-nav-list, .ike-nav.collapsed .ike-nav-hint { display: none; }

/* ---- Inselansicht ---- */
.ike-level { color: #8a6440; }
.ike-badge { display: inline-block; height: 13px; line-height: 13px; margin: 0 5px 0 -6px; padding: 0 4px;
    vertical-align: 1px; font-weight: bold; font-size: 9px; color: #542c0f;
    background: rgba(140, 90, 30, .16); border: 1px solid rgba(140, 90, 30, .45); border-radius: 3px;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, .45); }
.ike-caption { position: absolute; top: 100%; left: 50%; transform: translateX(-50%); margin-top: 1px;
    white-space: nowrap; font: bold 10px/12px Arial, Helvetica, sans-serif; color: #3b2006;
    text-shadow: 0 0 2px #fff6dc, 0 0 3px #fff6dc, 0 0 5px rgba(255, 246, 220, .9); }
.ike-caption .ike-place { font-weight: normal; color: #6b4a26; }
.ike-marks { position: absolute; top: 50%; left: 100%; transform: translateY(-50%); margin-left: 2px;
    display: flex; gap: 2px; white-space: nowrap; }
.ike-marks.after-icon { margin-left: 16px; }
.ike-mark { display: inline-block; height: 14px; line-height: 14px; padding: 0 3px; border-radius: 7px;
    font: bold 9px/14px Arial, sans-serif; color: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, .45); }
.ike-mark.green { background: #3f7d1e; }
.ike-mark.red { background: #a3261b; }
.ike-mark.treaty { background: #2b5d8a; }
.ike-faded { opacity: .55; }

/* ---- Weltkarte ---- */
.ike-empty-island { opacity: .45; }
.ike-tile-own { filter: drop-shadow(0 0 5px rgba(60, 130, 230, .95)) drop-shadow(0 0 2px rgba(60, 130, 230, .9)); }
.ike-tile-ally { filter: drop-shadow(0 0 4px rgba(70, 170, 60, .85)); }

/* ---- Einstellungen ---- */
.ike-modal-backdrop { position: fixed; inset: 0; z-index: 100000; display: flex; align-items: center; justify-content: center;
    background: rgba(0, 0, 0, .45); }
.ike-modal { width: 460px; max-width: 92vw; overflow: hidden; background: #fbf3dc;
    border: 1px solid #b98b45; border-radius: 8px; box-shadow: 0 8px 30px rgba(0, 0, 0, .5);
    font: 12px Arial, Helvetica, sans-serif; color: #542c0f; text-align: left; }
.ike-modal h3 { margin: 0; padding: 10px 14px; background: linear-gradient(#c79a55, #a5732f); color: #fff8e6;
    font-size: 15px; text-shadow: 0 1px 1px rgba(0, 0, 0, .4); }
.ike-tabs { display: flex; gap: 2px; padding: 8px 12px 0; background: #efdcae; border-bottom: 1px solid #b98b45; }
.ike-tab { padding: 7px 14px; margin-bottom: -1px; cursor: pointer; font-weight: bold; color: #7a5530;
    border: 1px solid transparent; border-bottom: 0; border-radius: 5px 5px 0 0; }
.ike-tab:hover { background: rgba(255, 255, 255, .35); }
.ike-tab.active { background: #fbf3dc; border-color: #b98b45; color: #542c0f; }
.ike-modal-body { height: 340px; max-height: 60vh; overflow-y: auto; padding: 4px 16px 12px; }
.ike-pane { display: none; }
.ike-pane.active { display: block; }
.ike-group-title { margin: 12px 0 4px; padding-bottom: 3px; border-bottom: 1px solid #e0c99a;
    font-weight: bold; font-size: 12px; color: #7a5530; }
.ike-opt { display: flex; align-items: flex-start; gap: 9px; padding: 5px 0; cursor: pointer; }
.ike-opt input { margin-top: 2px; }
.ike-opt b { display: block; }
.ike-opt small { display: block; margin-top: 1px; font-size: 11px; color: #8a6a45; }
.ike-route { display: flex; align-items: center; gap: 8px; padding: 5px 8px; margin-bottom: 4px;
    background: #f3e3bb; border: 1px solid #dcc08a; border-radius: 4px; }
.ike-route.inactive { opacity: .55; }
.ike-route-cities { flex: 1; font-weight: bold; }
.ike-route-amount { font-weight: bold; }
.ike-route-time { color: #8a6a45; font-size: 11px; }
.ike-empty { padding: 6px 0; font-style: italic; color: #8a6a45; }
.ike-supply-row { display: flex; align-items: center; gap: 8px; padding: 2px 0; }
.ike-supply-row span { flex: 1; }
.ike-supply-row input, .ike-input { padding: 4px 6px; border: 1px solid #b98b45; border-radius: 3px; background: #fffaf0;
    font: 12px Arial, sans-serif; color: #542c0f; }
.ike-supply-row input { width: 80px; text-align: right; }
.ike-input { width: 100%; box-sizing: border-box; }
.ike-legend { display: flex; flex-wrap: wrap; gap: 6px; padding: 4px 0; }
.ike-chip { padding: 2px 8px; border-radius: 9px; color: #fff; font-weight: bold; font-size: 11px; }
.ike-chip.neutral { background: rgba(140, 90, 30, .16); color: #542c0f; border: 1px solid rgba(140, 90, 30, .45); }
.ike-hint { margin-top: 4px; font-size: 11px; color: #8a6a45; }
.ike-hint a, .ike-ikt-body a { color: #7a3d0a; text-decoration: underline; }
.ike-ikt-card { margin: 12px 0 4px; padding: 12px; background: #f3e3bb; border: 1px solid #dcc08a; border-radius: 6px; }
.ike-ikt-head { display: flex; align-items: center; gap: 10px; }
.ike-ikt-head b { display: block; font-size: 13px; }
.ike-ikt-head small { display: block; margin-top: 2px; color: #8a6a45; }
.ike-ikt-dot { flex: none; width: 12px; height: 12px; border-radius: 50%; background: #b9a382; box-shadow: inset 0 0 0 2px rgba(0,0,0,.12); }
.ike-ikt-card.on .ike-ikt-dot { background: #4f9a2a; box-shadow: 0 0 6px rgba(79,154,42,.7); }
.ike-ikt-actions { margin-top: 10px; }
.ike-ikt-result { width: 420px; }
.ike-ikt-body { padding: 10px 16px 6px; }
.ike-ikt-body p { margin: 0 0 8px; }
.ike-ikt-link { margin: 6px 0 8px; padding: 6px 8px; background: #fffaf0; border: 1px solid #dcc08a; border-radius: 4px; word-break: break-all; }
.ike-menu { position: absolute; z-index: 100001; width: 260px; padding: 4px; background: #fbf3dc; border: 1px solid #b98b45;
    border-radius: 6px; box-shadow: 0 6px 20px rgba(0,0,0,.4); font: 12px Arial, Helvetica, sans-serif; color: #542c0f; text-align: left; }
.ike-menu-item { padding: 7px 9px; border-radius: 4px; cursor: pointer; }
.ike-menu-item:hover { background: #f0dcae; }
.ike-menu-item b { display: block; }
.ike-menu-item small { display: block; margin-top: 2px; font-size: 11px; color: #8a6a45; }
.ike-menu-item.disabled b { color: #a8957a; }
.ike-menu-item.disabled { cursor: pointer; }
.ike-modal-actions { display: flex; justify-content: flex-end; gap: 8px; padding: 10px 14px;
    background: #f3e3bb; border-top: 1px solid #dcc08a; }
.ike-btn { padding: 5px 12px; border: 1px solid #9a6b2a; border-radius: 4px; background: #f6e7c1; color: #542c0f;
    font-weight: bold; cursor: pointer; }
.ike-btn.ike-primary { background: linear-gradient(#c79a55, #a5732f); color: #fff8e6; }
.ike-m-report p { margin: 0 0 8px; color: #542c0f; }
.ike-m-report-text { width: 100%; box-sizing: border-box; font-size: 16px; padding: 8px; border: 1px solid #c9a46a;
    border-radius: 6px; background: #fffaf0; margin-bottom: 10px; }
`;
        $('<style id="ike-styles">').text(css).appendTo(document.head);
    }

    // ------------------------------------------------------------------
    // Einstellungsdialog
    // ------------------------------------------------------------------

    function openSettings(startTab) {
        $('.ike-modal-backdrop').remove();
        Tip.hide();

        const modal = $(`
<div class="ike-modal-backdrop">
  <div class="ike-modal">
    <h3>Ikariam Companion – Einstellungen</h3>
    <div class="ike-tabs">
      <div class="ike-tab active" data-tab="features">Funktionen</div>
      <div class="ike-tab" data-tab="trade">Handel &amp; Wein</div>
      <div class="ike-tab" data-tab="alliances">Allianzen</div>
      <div class="ike-tab" data-tab="ikatools">ika-tools</div>
    </div>
    <div class="ike-modal-body">
      <div class="ike-pane active" data-pane="features"></div>
      <div class="ike-pane" data-pane="trade">
        <div class="ike-group-title">Erkannte Handelsrouten</div>
        <div class="ike-routes"></div>
        <div class="ike-hint">Werden automatisch erkannt, sobald du im Hafen den Reiter „Handelsroute“ öffnest.</div>
        <div class="ike-group-title">Weitere Weinlieferungen pro Tag</div>
        <div class="ike-hint" style="margin-bottom: 4px;">Nur für regelmäßige Lieferungen ohne Handelsroute.</div>
        <div class="ike-supply-list"></div>
      </div>
      <div class="ike-pane" data-pane="alliances">
        <div class="ike-group-title">Farben in der Inselansicht</div>
        <div class="ike-legend"></div>
        <div class="ike-group-title">Verbündete Allianzen</div>
        <input type="text" class="ike-input ike-allies" placeholder="z. B. ABC, XYZ">
        <div class="ike-group-title">Feinde</div>
        <input type="text" class="ike-input ike-enemies" placeholder="z. B. EVIL, BAD">
        <div class="ike-hint">Allianzkürzel durch Komma getrennt, Groß-/Kleinschreibung egal. Deine eigene Allianz wird automatisch erkannt.</div>
      </div>
      <div class="ike-pane" data-pane="ikatools"></div>
    </div>
    <div class="ike-modal-actions">
      <button class="ike-btn ike-cancel">Abbrechen</button>
      <button class="ike-btn ike-primary ike-save">Speichern &amp; neu laden</button>
    </div>
  </div>
</div>`);

        // Tabs
        modal.find('.ike-tab').on('click', function () {
            const tab = this.getAttribute('data-tab');
            modal.find('.ike-tab').removeClass('active');
            modal.find('.ike-pane').removeClass('active');
            $(this).addClass('active');
            modal.find('.ike-pane[data-pane="' + tab + '"]').addClass('active');
        });
        IkaTools.settingsPane(modal.find('[data-pane="ikatools"]'));
        if (typeof startTab === 'string') modal.find('.ike-tab[data-tab="' + startTab + '"]').trigger('click');

        // Funktionen, nach Gruppen
        const features = modal.find('[data-pane="features"]');
        let group = null;
        Object.entries(MODULES).forEach(([key, [grp, title, desc]]) => {
            if (grp !== group) {
                group = grp;
                features.append($('<div class="ike-group-title">').text(grp));
            }
            const row = $('<label class="ike-opt"><input type="checkbox"><span><b></b><small></small></span></label>');
            row.find('input').attr('data-module', key).prop('checked', Settings.enabled(key));
            row.find('b').text(title);
            row.find('small').text(desc);
            features.append(row);
        });

        // Handel & Wein
        const cityNames = {};
        const rel = W.ikariam?.model?.relatedCityData || {};
        Object.keys(rel).filter((k) => k.startsWith('city_')).forEach((k) => { cityNames[rel[k].id] = rel[k]; });

        const routeBox = modal.find('.ike-routes');
        if (TradeRoutes.list.length === 0) {
            routeBox.append($('<div class="ike-empty">').text('Noch keine Handelsrouten erkannt.'));
        }
        TradeRoutes.list.forEach((r) => {
            const line = $('<div class="ike-route">');
            line.append(gameIcon(RES[r.good].name, 16));
            line.append($('<span class="ike-route-cities">').text(((cityNames[r.from] || {}).name || r.from) + ' → ' + ((cityNames[r.to] || {}).name || r.to)));
            line.append($('<span class="ike-route-amount">').text(r.amount.toLocaleString('de-DE') + ' ' + RES[r.good].label));
            line.append($('<span class="ike-route-time">').text('täglich ' + r.hour + ':00 Uhr'));
            if (!r.active) {
                line.addClass('inactive').append($('<span class="ike-route-time">').text('abgelaufen'));
            }
            routeBox.append(line);
        });

        const supplyList = modal.find('.ike-supply-list');
        Object.values(cityNames).forEach((c) => {
            const row = $('<label class="ike-supply-row"><span></span><input type="number" min="0" step="1" placeholder="0"></label>');
            row.find('span').text(c.name + ' ' + String(c.coords || '').trim());
            row.find('input').attr('data-city', c.id).val((Settings.data.wineSupply || {})[c.id] || '');
            supplyList.append(row);
        });

        // Allianzen
        const legend = modal.find('.ike-legend');
        Object.values(RELATION).forEach((r) => {
            legend.append($('<span class="ike-chip">').text(r.label).css('background', r.color));
        });
        legend.append($('<span class="ike-chip neutral">').text('Sonstige'));
        const ownAlly = OwnAlly.get();
        if (String(W.ikariam?.model?.avatarAllyId || '0') === '0') {
            legend.after($('<div class="ike-hint">').text('Du bist derzeit in keiner Allianz.'));
        } else if (ownAlly && ownAlly.id === String(W.ikariam.model.avatarAllyId)) {
            legend.after($('<div class="ike-route">')
                .append($('<span class="ike-chip">').text(ownAlly.tag).css('background', RELATION.own.color))
                .append($('<span class="ike-route-cities">').text(ownAlly.name))
                .append($('<span class="ike-route-time">').text('eigene Allianz, automatisch erkannt')));
        } else {
            legend.after($('<div class="ike-hint">').text('Deine Allianz wird automatisch grün markiert. Name und Kürzel erscheinen hier, sobald du die Botschaft öffnest.'));
        }
        modal.find('.ike-allies').val(Settings.data.allies || '');
        modal.find('.ike-enemies').val(Settings.data.enemies || '');

        // Schließen / Speichern
        modal.on('click', (e) => {
            if (e.target === modal[0]) {
                modal.remove();
            }
        });
        modal.find('.ike-cancel').on('click', () => modal.remove());
        modal.find('.ike-save').on('click', () => {
            modal.find('input[data-module]').each(function () {
                Settings.data.modules[this.getAttribute('data-module')] = this.checked;
            });
            Settings.data.allies = modal.find('.ike-allies').val();
            Settings.data.enemies = modal.find('.ike-enemies').val();
            Settings.data.wineSupply = {};
            modal.find('input[data-city]').each(function () {
                const v = parseInt(this.value, 10);
                if (v > 0) {
                    Settings.data.wineSupply[this.getAttribute('data-city')] = v;
                }
            });
            Settings.save();
            location.reload();
        });

        $('body').append(modal);
    }

    // ------------------------------------------------------------------
    // Modul: Städteleiste
    // ------------------------------------------------------------------

    // ------------------------------------------------------------------
    // Angeheftetes Fenster (wie Tooltip, aber anklickbar, mit Aktionen)
    // ------------------------------------------------------------------

    const Pop = {
        el: null,

        open(anchor, spec, actions) {
            this.close();
            Tip.hide();
            const box = $('<div class="ike-tooltip ike-pop">').append(Tip.render(spec));
            const close = $('<a href="#" class="ike-pop-close" title="Schließen">×</a>')
                .on('click', (e) => { e.preventDefault(); this.close(); });
            box.prepend(close);
            if (actions && actions.length) {
                const list = $('<div class="ike-actions">');
                actions.forEach((a) => {
                    if (a.group) {
                        list.append($('<div class="ike-action-group">').text(a.group));
                        return;
                    }
                    const link = $('<a href="#" class="ike-action">');
                    if (a.icon) link.append(gameIcon(a.icon, 14));
                    link.append($('<span>').text(a.label));
                    if (a.hint) link.append($('<small>').text(a.hint));
                    link.on('click', (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        this.close();
                        a.run();
                    });
                    list.append(link);
                });
                box.append(list);
            }
            box.on('click mousedown', (e) => e.stopPropagation());
            $('body').append(box);
            this.el = box;

            // neben dem Anker, innerhalb des Fensters
            const r = anchor.getBoundingClientRect();
            const w = box.outerWidth();
            const h = box.outerHeight();
            let x = r.right + 8;
            let y = r.bottom - h;
            if (x + w > window.innerWidth - 4) x = Math.max(4, r.left - w - 8);
            if (document.body.classList.contains('ike-mobile')) {
                x = Math.max(8, (window.innerWidth - w) / 2);
                y = r.bottom + 6 + h < window.innerHeight - 60 ? r.bottom + 6 : r.top - h - 6;
            }
            y = Math.min(Math.max(4, y), window.innerHeight - h - 4);
            box.css({ left: x, top: y });

            setTimeout(() => $(document).one('mousedown.ikepop', () => this.close()), 0);
        },

        close() {
            $(document).off('mousedown.ikepop');
            if (this.el) {
                this.el.remove();
                this.el = null;
            }
        },
    };

    // ------------------------------------------------------------------
    // Hafen merken (für den Sprung zu den Handelsrouten)
    // ------------------------------------------------------------------

    const Ports = {
        key: 'ikePorts',
        data: null,

        load() {
            if (!this.data) {
                try {
                    this.data = JSON.parse(localStorage.getItem(this.key)) || {};
                } catch (e) {
                    this.data = {};
                }
            }
            return this.data;
        },

        set(cityId, position) {
            this.load();
            if (this.data[cityId] !== position) {
                this.data[cityId] = position;
                localStorage.setItem(this.key, JSON.stringify(this.data));
            }
        },

        scan() {
            // Reiter im Hafenfenster tragen cityId und position
            $('[onclick*="view=port"]').each(function () {
                const m = String(this.getAttribute('onclick')).match(/cityId=(\d+)&(?:amp;)?position=(\d+)/);
                if (m) Ports.set(m[1], parseInt(m[2], 10));
            });
            // Stadtansicht: Bauplatz mit Hafen
            const sel = selectedCity();
            if (sel && sel.relationship === 'ownCity') {
                $('#locations [id^="position"]').each(function () {
                    if (/\bport\b/.test(this.className)) {
                        Ports.set(String(sel.id), parseInt(this.id.replace('position', ''), 10));
                    }
                });
            }
        },

        any(preferId) {
            this.load();
            if (preferId && this.data[preferId] !== undefined) {
                return { cityId: String(preferId), position: this.data[preferId] };
            }
            const id = Object.keys(this.data)[0];
            return id ? { cityId: id, position: this.data[id] } : null;
        },
    };

    function selectedCity() {
        const rel = W.ikariam?.model?.relatedCityData;
        return rel && rel[rel.selectedCity];
    }

    function cityName(id) {
        const rel = W.ikariam?.model?.relatedCityData || {};
        const c = rel['city_' + id];
        return c ? c.name : String(id);
    }

    function openView(url) {
        if (typeof W.ajaxHandlerCall === 'function') {
            W.ajaxHandlerCall(url);
        } else {
            location.href = url;
        }
    }

    // wartet, bis check() etwas Wahres liefert (oder gibt nach timeout null)
    function waitFor(check, timeout = 10000) {
        return new Promise((resolve) => {
            const t0 = Date.now();
            const tick = () => {
                let v = null;
                try { v = check(); } catch (e) { v = null; }
                if (v) return resolve(v);
                if (Date.now() - t0 > timeout) return resolve(null);
                setTimeout(tick, 150);
            };
            tick();
        });
    }

    // ------------------------------------------------------------------
    // Transport: Stadt wechseln, Handelsschiff-Fenster öffnen, Mengen eintragen.
    // Abgeschickt wird nichts – das macht der Spieler selbst.
    // ------------------------------------------------------------------

    const Transport = {
        pendingKey: 'ikePendingTransport',

        async open(fromId, toId, amounts) {
            fromId = String(fromId);
            toId = String(toId);
            const job = { fromId, toId, amounts, t: Date.now() };
            sessionStorage.setItem(this.pendingKey, JSON.stringify(job));

            const sel = selectedCity();
            if (!sel || String(sel.id) !== fromId) {
                Navigation.changeCity(fromId);
                const ok = await waitFor(() => String((selectedCity() || {}).id) === fromId, 10000);
                if (!ok) return; // ggf. lädt die Seite neu – resume() macht dann weiter
            }
            await this.continueJob(job);
        },

        // nach einem Neuladen der Seite einen angefangenen Auftrag fortsetzen
        resume() {
            let job = null;
            try {
                job = JSON.parse(sessionStorage.getItem(this.pendingKey));
            } catch (e) {
                job = null;
            }
            if (job && Date.now() - job.t < 30000 && String((selectedCity() || {}).id) === job.fromId) {
                this.continueJob(job);
            } else {
                sessionStorage.removeItem(this.pendingKey);
            }
        },

        async continueJob(job) {
            sessionStorage.removeItem(this.pendingKey);
            openView('?view=transport&destinationCityId=' + job.toId);
            const field = (i) => {
                const r = RES[i];
                const names = r.name === 'glass' ? ['glass', 'crystal'] : [r.name];
                for (const n of names) {
                    const el = $('#textfield_' + n);
                    if (el.length) return el;
                }
                const el = $('#transport input[name="' + (i === 0 ? 'cargo_resource' : 'cargo_tradegood' + i) + '"]');
                return el.length ? el : null;
            };
            const ready = await waitFor(() => field(0), 10000);
            if (!ready) {
                console.warn(LOG, 'Transportfenster nicht gefunden – Mengen bitte selbst eintragen', job);
                return;
            }
            job.amounts.forEach((amount, i) => {
                const el = field(i);
                if (!el || !amount) return;
                el.val(Math.floor(amount));
                ['input', 'keyup', 'change', 'blur'].forEach((ev) => el[0].dispatchEvent(new Event(ev, { bubbles: true })));
                el.addClass('ike-prefilled');
            });
        },
    };

    // ------------------------------------------------------------------
    // Handelsrouten: Hafen öffnen und passende Route markieren/vorbelegen
    // ------------------------------------------------------------------

    const RouteJump = {
        async open(route, newAmount) {
            const port = Ports.any(route && route.from);
            if (!port) {
                alert('Öffne einmal deinen Hafen (Reiter „Handelsrouten“), dann kann ich direkt dorthin springen.');
                return;
            }
            openView('?view=port&activeTab=tabTradeRoutes&cityId=' + port.cityId + '&position=' + port.position);
            if (!route) return;
            const form = await waitFor(() => {
                const forms = $('#tradeRouteBox form[id^="tradeRouteForm"]');
                const hit = forms.filter(function () {
                    const f = $(this);
                    const val = (n) => parseInt(f.find('select[name="' + n + '"] option[selected]').attr('value'), 10);
                    return val('city1Id') === route.from && val('city2Id') === route.to
                        && val('tradegood') === route.good && val('time') === route.hour;
                });
                return hit.length ? hit.first() : null;
            }, 10000);
            if (!form) return;
            form.addClass('ike-route-hit');
            form[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
            if (newAmount) {
                const input = form.find('input[name="number"]');
                input.val(newAmount).addClass('ike-prefilled');
                ['input', 'keyup', 'change'].forEach((ev) => input[0].dispatchEvent(new Event(ev, { bubbles: true })));
            }
        },
    };

    // ------------------------------------------------------------------
    // Rohstoffe in anderen Städten
    // ------------------------------------------------------------------

    // was eine Stadt abgeben kann, ohne sich selbst zu schaden (Wein: 1 Tag Verbrauch bleibt)
    function spareOf(cityId, i) {
        const d = CityStore.current(cityId);
        if (!d) return 0;
        const reserve = i === 1 ? Math.max(0, d.wineSpendPerDay) : 0;
        return Math.max(0, Math.floor(d.res[i] - reserve));
    }

    // Spender für eine Bedarfsliste [5], beste zuerst
    function donors(targetId, need) {
        targetId = String(targetId);
        return Navigation.cities
            .filter((c) => c.id !== targetId && CityStore.data[c.id])
            .map((c) => {
                const give = need.map((n, i) => (n > 0 ? Math.min(n, spareOf(c.id, i)) : 0));
                const total = give.reduce((a, b) => a + b, 0);
                const covers = need.every((n, i) => n <= 0 || give[i] >= n);
                return { city: c, give, total, covers };
            })
            .filter((d) => d.total > 0)
            .sort((a, b) => (b.covers - a.covers) || (b.total - a.total));
    }

    function roundUp(n, step = 100) {
        return Math.ceil(n / step) * step;
    }

    // ------------------------------------------------------------------
    // Baukosten: fehlende Rohstoffe aus anderen Städten anbieten
    // ------------------------------------------------------------------

    const BuildCost = {
        resIndex(li) {
            const cls = ' ' + li.className + ' ';
            if (/ (wood|resource) /.test(cls)) return 0;
            if (/ wine /.test(cls)) return 1;
            if (/ marble /.test(cls)) return 2;
            if (/ (glass|crystal) /.test(cls)) return 3;
            if (/ sulfur /.test(cls)) return 4;
            return -1;
        },

        apply() {
            const lists = $('#buildingUpgrade ul.resources');
            if (lists.length === 0) return;
            const sel = selectedCity();
            if (!sel || sel.relationship !== 'ownCity') return;
            CityStore.snapshot();
            const here = CityStore.current(String(sel.id));
            if (!here) return;

            lists.each((_, ul) => {
                const cost = [0, 0, 0, 0, 0];
                $(ul).children('li').each((__, li) => {
                    const i = this.resIndex(li);
                    if (i < 0) return;
                    const clone = $(li).clone();
                    clone.find('.accesshint, .ike-buildhelp').remove();
                    const n = parseInt(clone.text().replace(/[^\d]/g, ''), 10);
                    if (n > 0) cost[i] = n;
                });
                const need = cost.map((c, i) => Math.max(0, Math.ceil(c - here.res[i])));
                const key = sel.id + ':' + need.join(',');
                if (ul.getAttribute('data-ike') === key) return;
                ul.setAttribute('data-ike', key);
                $(ul).siblings('.ike-buildhelp').remove();
                $(ul).children('li').removeClass('ike-tip ike-missing');

                if (need.every((n) => n === 0)) return;
                this.render(ul, String(sel.id), need, here, cost);
            });
        },

        render(ul, cityId, need, here, cost) {
            const fmt = (n) => Math.round(n).toLocaleString('de-DE');
            const list = donors(cityId, need);

            // Tooltip an jedem fehlenden Rohstoff
            $(ul).children('li').each((_, li) => {
                const i = this.resIndex(li);
                if (i < 0 || !need[i]) return;
                const rows = [['Benötigt', fmt(cost[i])], ['Vorhanden', fmt(here.res[i])], ['Fehlt', fmt(need[i]), 'bad']];
                if (here.perHour[i] > 0) {
                    rows.push(['Selbst erwirtschaftet in', fmtDuration(need[i] / here.perHour[i] * 3600)]);
                }
                const others = Navigation.cities.filter((c) => c.id !== cityId && CityStore.data[c.id]);
                if (others.length) {
                    rows.push('-');
                    others.forEach((c) => {
                        const s = spareOf(c.id, i);
                        rows.push([c.name, fmt(s), s >= need[i] ? 'good' : (s > 0 ? 'warn' : '')]);
                    });
                }
                $(li).addClass('ike-missing');
                Tip.attach(li, { title: RES[i].label + ' in anderen Städten', icon: RES[i].name, rows });
            });

            const box = $('<div class="ike-buildhelp">');
            const missing = $('<div class="ike-bh-need">').append($('<b>').text('Es fehlt: '));
            need.forEach((n, i) => {
                if (n) missing.append($('<span class="ike-res">').append(gameIcon(RES[i].name, 13)).append(document.createTextNode(fmt(n))));
            });
            box.append(missing);

            if (list.length === 0) {
                box.append($('<div class="ike-hint">').text('Keine andere Stadt hat genug übrig (bzw. noch nicht geöffnet).'));
            } else {
                list.slice(0, 3).forEach((d) => {
                    const btn = $('<a href="#" class="ike-action">');
                    btn.append($('<span>').text((d.covers ? 'Alles aus ' : 'Teil aus ') + d.city.name + ' holen'));
                    const parts = d.give.map((g, i) => (g ? RES[i].label + ' ' + fmt(g) : null)).filter(Boolean).join(', ');
                    btn.append($('<small>').text(parts));
                    btn.on('click', (e) => {
                        e.preventDefault();
                        Transport.open(d.city.id, cityId, d.give.map((g) => (g ? roundUp(g) : 0))
                            .map((g, i) => Math.min(g, spareOf(d.city.id, i))));
                    });
                    box.append(btn);
                });
            }
            $(ul).after(box);
        },
    };

    // ------------------------------------------------------------------
    // Datensammlung & KI-Export
    // Merkt sich beim Öffnen von Ansichten alles, was den eigenen Spieler betrifft,
    // und baut daraus auf Knopfdruck einen Markdown-Export.
    // ------------------------------------------------------------------

    const Intel = {
        key: 'ikeIntel',
        data: null,
        dirty: false,

        // Ansichten, die nicht zu einer Stadt gehören
        GLOBAL_VIEW: /Advisor|^finances$|^embassy$|^researchOverview$|^research/i,
        // nicht sammeln: Shop, Nachrichten, fremde Spieler, Formulare, Berichte (eigenes Modul)
        SKIP_VIEW: /^(options|premium\w*|ikipedia|sendIKMessage|diplomacyAdvisor\w*|premiumDiplomacyAdvisor|highscore|allyHighscore|avatarProfile|cityDetails|transport|plunder|blockade|deployment|sendSpy|spyMissions|militaryAdvisorReportView|militaryAdvisorCombatList|takeOffer|friendListEdit|unitdescription|buildingDetail|version|inventory|dailyTasks)$/i,
        MAX_VIEW_TEXT: 6000,
        MAX_VIEWS: 160,

        load() {
            if (this.data) return this.data;
            try {
                this.data = JSON.parse(localStorage.getItem(this.key)) || {};
            } catch (e) {
                this.data = {};
            }
            this.data.buildings = this.data.buildings || {};
            this.data.islands = this.data.islands || {};
            this.data.views = this.data.views || {};
            return this.data;
        },

        save() {
            if (!this.dirty) return;
            this.dirty = false;
            try {
                localStorage.setItem(this.key, JSON.stringify(this.data));
            } catch (e) {
                // Speicher voll: älteste Ansichten verwerfen und erneut versuchen
                const views = Object.entries(this.data.views).sort((a, b) => a[1].t - b[1].t);
                views.slice(0, Math.ceil(views.length / 3)).forEach(([k]) => delete this.data.views[k]);
                try { localStorage.setItem(this.key, JSON.stringify(this.data)); } catch (e2) { console.warn(LOG, 'Datensammlung: Speicher voll'); }
            }
        },

        set(path, key, value) {
            const box = this.data[path];
            const old = box[key];
            const cmp = (o) => JSON.stringify({ ...o, t: 0 });
            if (old && cmp(old) === cmp(value)) return;
            box[key] = value;
            this.dirty = true;
        },

        ownCityIds() {
            const rel = W.ikariam?.model?.relatedCityData || {};
            return Object.keys(rel).filter((k) => k.startsWith('city_') && rel[k].relationship === 'ownCity').map((k) => String(rel[k].id));
        },

        scan() {
            this.load();
            const screen = (() => { try { return W.ikariam.getScreen().data; } catch (e) { return null; } })();
            const own = this.ownCityIds();

            if (screen && Array.isArray(screen.position) && own.includes(String(screen.id))) {
                this.scanCity(screen);
            } else if (screen && screen.cities && screen.id !== undefined) {
                this.scanIsland(screen, own);
            }
            this.scanView();
            this.save();
        },

        // Gebäude der eigenen Stadt aus den Bildschirmdaten des Spiels
        scanCity(screen) {
            const list = [];
            screen.position.forEach((p, pos) => {
                if (!p || !p.building || /buildingGround|constructionSite_empty/.test(p.building)) return;
                const b = {
                    pos,
                    id: String(p.building).replace(/\s*constructionSite\s*/, '').trim(),
                    name: p.name || p.building,
                    level: parseInt(p.level, 10) || 0,
                };
                if (/constructionSite/.test(p.building) || p.isBusy || p.completed) {
                    b.upgrading = true;
                    if (p.completed) b.done = Number(p.completed);
                }
                list.push(b);
            });
            const info = {};
            Object.entries(screen).forEach(([k, v]) => {
                if ((typeof v === 'number' || typeof v === 'string') && String(v).length < 80 && !/token|hash|actionRequest/i.test(k)) {
                    info[k] = v;
                }
            });
            this.set('buildings', String(screen.id), { t: Date.now(), list, info });
        },

        // Inseln mit eigenen Städten: Ressourcenstufen, Wunder, Nachbarn
        scanIsland(screen, own) {
            const cities = (screen.cities || []).filter((c) => c && c.type === 'city');
            if (!cities.some((c) => own.includes(String(c.id)))) return;
            const info = {};
            Object.entries(screen).forEach(([k, v]) => {
                if ((typeof v === 'number' || typeof v === 'string') && String(v).length < 80 && !/token|hash|actionRequest/i.test(k)) {
                    info[k] = v;
                }
            });
            const neighbors = cities.map((c) => ({
                name: c.name,
                level: parseInt(c.level, 10) || 0,
                owner: c.ownerName,
                ally: c.ownerAllyTag || '',
                own: own.includes(String(c.id)),
                state: c.state || '',
            }));
            this.set('islands', String(screen.id), { t: Date.now(), info, neighbors });
        },

        // Inhalt des gerade offenen Spielfensters als lesbarer Text
        // Alle offenen Fenster: DIV#<view>.mainContentBox. Die Template-Daten des Spiels
        // bleiben bei Beratern oft auf dem zuletzt geöffneten Gebäude stehen, daher über das DOM.
        scanView() {
            const boxes = $('.mainContentBox:visible').get();
            const tv = templateView();
            if (!boxes.length && tv) {
                const el = document.getElementById(tv);
                if (el) boxes.push(el);
            }
            boxes.forEach((el) => { if (el.id) this.scanBox(el.id, el); });
        },

        scanBox(view, el) {
            if (this.SKIP_VIEW.test(view)) return;
            const text = domText(el).slice(0, this.MAX_VIEW_TEXT);
            if (text.length < 20) return;

            const global = this.GLOBAL_VIEW.test(view);
            const sel = selectedCity();
            const cityId = !global && sel && sel.relationship === 'ownCity' ? String(sel.id) : null;
            if (!global && !cityId) return; // Gebäude fremder Städte nicht sammeln
            const titleEl = $(el).find('h3, .header h3, #js_mainBoxHeaderTitle').first();
            const title = (titleEl.text() || view).replace(/\s+/g, ' ').trim();
            const key = global ? view : view + '@' + cityId;
            const old = this.data.views[key];
            if (old && old.text === text) return;
            this.data.views[key] = { t: Date.now(), view, title, cityId, text };
            this.dirty = true;

            const keys = Object.keys(this.data.views);
            if (keys.length > this.MAX_VIEWS) {
                keys.sort((a, b) => this.data.views[a].t - this.data.views[b].t)
                    .slice(0, keys.length - this.MAX_VIEWS).forEach((k) => delete this.data.views[k]);
            }
        },

        clear() {
            localStorage.removeItem(this.key);
            this.data = null;
            this.load();
        },

        stats() {
            this.load();
            return {
                cities: Object.keys(this.data.buildings).length,
                islands: Object.keys(this.data.islands).length,
                views: Object.keys(this.data.views).length,
            };
        },

        // ---------------- Export ----------------

        exportText() {
            this.load();
            const m = W.ikariam?.model || {};
            const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('de-DE');
            const ts = (t) => (t ? new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');
            const age = (t) => (t ? 'vor ' + fmtDuration((Date.now() - t) / 1000) : 'nie');
            const L = [];
            const world = location.hostname.split('.')[0];
            const cities = Navigation.cities.length ? Navigation.cities : this.ownCityIds().map((id) => ({ id, name: cityName(id), coords: '' }));
            const queue = buildQueue();

            L.push('# Ikariam – Spielstand für Planung');
            L.push('');
            L.push('Welt: ' + world + ' · Export: ' + ts(Date.now()) + ' · erzeugt vom Ikariam Companion');
            L.push('');
            L.push('Hinweise zu den Daten:');
            L.push('- Rohstoffe sind ab dem letzten Besuch der Stadt hochgerechnet (Produktion, Weinverbrauch, Handelsrouten), gedeckelt aufs Lager.');
            L.push('- Jede Angabe trägt ihr Alter („Stand“). Alte Werte können überholt sein.');
            L.push('- Abschnitt „Erfasste Spielfenster“ ist Rohtext aus dem Spiel (Tabellenspalten mit „|“ getrennt).');
            L.push('- Rohstoff-Indizes im Spiel: 0 Baumaterial, 1 Wein, 2 Marmor, 3 Kristallglas, 4 Schwefel.');
            L.push('');

            // Konto
            L.push('## Konto');
            const ships = (sel, fb) => { const t = $(sel).first().text().replace(/[^\d]/g, ''); return t !== '' ? parseInt(t, 10) : fb; };
            const acc = [
                ['Spieler-ID', m.avatarId],
                ['Allianz', (OwnAlly.get() || {}).tag ? '[' + OwnAlly.get().tag + '] ' + (OwnAlly.get().name || '') : (String(m.avatarAllyId || '0') !== '0' ? 'ID ' + m.avatarAllyId : 'keine')],
                ['Gold', goldNow() !== undefined ? fmt(goldNow()) : undefined],
                ['Gold-Einnahmen/h', m.income !== undefined ? fmt(m.income) : undefined],
                ['Gold-Unterhalt/h', m.upkeep !== undefined ? fmt(m.upkeep) : undefined],
                ['Handelsschiffe frei/gesamt', ships('#js_GlobalMenu_freeTransporters', m.freeTransporters) + ' / ' + ships('#js_GlobalMenu_maxTransporters', m.maxTransporters)],
                ['Frachtschiffe frei/gesamt', m.maxFreighters ? (m.freeFreighters || 0) + ' / ' + m.maxFreighters : undefined],
                ['Ambrosia', m.ambrosia],
                ['Anzahl Städte', cities.length],
            ].filter((r) => r[1] !== undefined && r[1] !== '');
            acc.forEach((r) => L.push('- ' + r[0] + ': ' + r[1]));
            L.push('');

            // Städte
            L.push('## Städte');
            cities.forEach((c) => {
                const good = RES[c.good];
                L.push('');
                L.push('### ' + c.name + ' ' + (c.coords || '') + ' (Stadt-ID ' + c.id + ')');
                if (good) L.push('- Luxusgut der Insel: ' + good.label);
                const d = CityStore.current(c.id);
                const snap = CityStore.data[c.id];
                if (d) {
                    L.push('- Rohstoffe (Stand ' + age(snap.t) + ', hochgerechnet):');
                    L.push('');
                    L.push('| Rohstoff | Vorrat | Lager max | pro Stunde |');
                    L.push('|---|---:|---:|---:|');
                    RES.forEach((r, i) => L.push('| ' + r.label + ' | ' + fmt(d.res[i]) + ' | ' + fmt(d.max[i]) + ' | ' + (d.perHour[i] ? (d.perHour[i] > 0 ? '+' : '') + fmt(d.perHour[i]) : '0') + ' |'));
                    L.push('');
                    L.push((d.wineSpendPerDay >= 0 ? '- Weinbedarf pro Tag (Verbrauch minus Eigenproduktion): ' + fmt(d.wineSpendPerDay)
                        : '- Weinüberschuss pro Tag aus Eigenproduktion: ' + fmt(-d.wineSpendPerDay))
                        + ' · Weinlieferung pro Tag per Handelsroute: ' + fmt(d.wineIn)
                        + (d.manual ? ' · weitere Lieferungen pro Tag: ' + fmt(d.manual) : '')
                        + (d.wineOut ? ' · abgehend pro Tag: ' + fmt(d.wineOut) : ''));
                } else {
                    L.push('- Rohstoffe: unbekannt (Stadt noch nicht geöffnet)');
                }
                const q = queue[c.name] || [];
                L.push('- Bauaufträge: ' + (q.length ? q.map((t) => 'fertig ' + ts(t * 1000)).join(', ') : 'keiner'));

                const b = this.data.buildings[c.id];
                if (b) {
                    L.push('- Gebäude (Stand ' + age(b.t) + '):');
                    L.push('');
                    L.push('| Platz | Gebäude | Stufe | Status |');
                    L.push('|---:|---|---:|---|');
                    b.list.slice().sort((x, y) => x.pos - y.pos).forEach((x) => {
                        L.push('| ' + x.pos + ' | ' + x.name + ' (' + x.id + ') | ' + x.level + ' | '
                            + (x.upgrading ? 'wird ausgebaut' + (x.done ? ', fertig ' + ts(x.done * 1000) : '') : '') + ' |');
                    });
                    L.push('');
                } else {
                    L.push('- Gebäude: unbekannt (Stadtansicht noch nicht geöffnet)');
                }

                const cityViews = Object.values(this.data.views).filter((v) => v.cityId === c.id);
                if (cityViews.length) {
                    L.push('- Erfasste Gebäudefenster dieser Stadt: ' + cityViews.map((v) => v.title).join(', ') + ' (Inhalt siehe unten)');
                }
            });
            L.push('');

            // Handelsrouten
            L.push('## Handelsrouten');
            if (TradeRoutes.list.length) {
                L.push('');
                L.push('| Von | Nach | Gut | Menge | Uhrzeit | aktiv |');
                L.push('|---|---|---|---:|---:|---|');
                TradeRoutes.list.forEach((r) => L.push('| ' + cityName(r.from) + ' | ' + cityName(r.to) + ' | '
                    + ((RES[r.good] || {}).label || r.good) + ' | ' + fmt(r.amount) + ' | ' + r.hour + ':00 | ' + (r.active ? 'ja' : 'nein') + ' |'));
            } else {
                L.push('- keine bekannt (Hafen → Handelsrouten einmal öffnen)');
            }
            L.push('');

            // Inseln
            const islands = Object.entries(this.data.islands);
            if (islands.length) {
                L.push('## Inseln mit eigenen Städten');
                islands.forEach(([id, isl]) => {
                    const i = isl.info;
                    L.push('');
                    L.push('### ' + (i.name || 'Insel ' + id) + (i.xCoord !== undefined ? ' [' + i.xCoord + ':' + i.yCoord + ']' : '') + ' (Stand ' + age(isl.t) + ')');
                    const facts = Object.entries(i).filter(([k]) => !/^(id|name|xCoord|yCoord)$/.test(k)).map(([k, v]) => k + '=' + v);
                    if (facts.length) L.push('- Daten: ' + facts.join(', '));
                    L.push('- Städte: ' + isl.neighbors.map((n) => n.name + ' (St. ' + n.level + ', ' + (n.own ? 'eigene' : (n.owner || '?') + (n.ally ? ' [' + n.ally + ']' : '')) + (n.state ? ', ' + n.state : '') + ')').join('; '));
                });
                L.push('');
            }

            // Kämpfe
            try { Reports.load(); } catch (e) { /* Modul aus */ }
            const fights = Object.values(Reports.data || {}).sort((a, b) => b.time - a.time).slice(0, 20);
            if (fights.length) {
                L.push('## Letzte Kämpfe (max. 5 Tage)');
                fights.forEach((f) => L.push('- ' + ts(f.time) + ': ' + ((f.targetCity || {}).name || '?') + ' ' + ((f.targetCity || {}).coords || '')
                    + ' – Gegner ' + ((f.targetPlayer || {}).name || '?') + ' – ' + (f.result === 'green' ? 'gewonnen' : f.result === 'red' ? 'verloren' : f.result || '?')));
                L.push('');
            }

            // Rohtexte
            const views = Object.values(this.data.views).sort((a, b) => (a.cityId || '').localeCompare(b.cityId || '') || a.view.localeCompare(b.view));
            L.push('## Erfasste Spielfenster');
            if (!views.length) {
                L.push('- noch keine (Berater, Forschung, Rathaus, Kaserne usw. einmal öffnen)');
            }
            views.forEach((v) => {
                L.push('');
                L.push('### ' + v.title + (v.cityId ? ' – ' + cityName(v.cityId) : '') + ' (Fenster ' + v.view + ', Stand ' + age(v.t) + ')');
                L.push('```');
                L.push(v.text);
                L.push('```');
            });
            L.push('');
            L.push('## Noch fehlende Daten');
            const missing = [];
            cities.forEach((c) => {
                if (!CityStore.data[c.id]) missing.push(c.name + ': Rohstoffe');
                if (!this.data.buildings[c.id]) missing.push(c.name + ': Gebäude');
            });
            const have = (re) => views.some((v) => re.test(v.view));
            if (!have(/research/i)) missing.push('Forschung (Forschungsberater öffnen)');
            if (!have(/^militaryAdvisor$|cityMilitary/i)) missing.push('Militär (Militärberater bzw. „Truppen in der Stadt“ öffnen)');
            if (!have(/finances/i)) missing.push('Finanzen (Gold → Finanzen öffnen)');
            L.push(missing.length ? missing.map((x) => '- ' + x).join('\n') : '- nichts Wesentliches');
            return L.join('\n');
        },

        openExport() {
            this.scan();
            const text = this.exportText();
            const s = this.stats();
            const modal = $(`
<div class="ike-modal-backdrop">
  <div class="ike-modal" style="width: 760px;">
    <h3>KI-Export</h3>
    <div class="ike-modal-body ike-export-body">
      <div class="ike-hint ike-export-info"></div>
      <textarea class="ike-export-text" readonly spellcheck="false"></textarea>
    </div>
    <div class="ike-modal-actions">
      <button class="ike-btn ike-export-clear" style="margin-right: auto;">Gesammelte Daten löschen</button>
      <button class="ike-btn ike-export-file">Als Datei speichern</button>
      <button class="ike-btn ike-cancel">Schließen</button>
      <button class="ike-btn ike-primary ike-export-copy">In Zwischenablage kopieren</button>
    </div>
  </div>
</div>`);
            modal.find('.ike-export-info').text(fmt2(text.length) + ' Zeichen · ' + s.cities + ' Städte mit Gebäuden · '
                + s.islands + ' Inseln · ' + s.views + ' Spielfenster erfasst. Je mehr Fenster du öffnest, desto vollständiger wird der Export.');
            modal.find('.ike-export-text').val(text);
            const close = () => modal.remove();
            modal.on('click', (e) => { if (e.target === modal[0]) close(); });
            modal.find('.ike-cancel').on('click', close);
            modal.find('.ike-export-copy').on('click', (e) => {
                const btn = $(e.currentTarget);
                const done = () => { btn.text('Kopiert ✓'); setTimeout(() => btn.text('In Zwischenablage kopieren'), 2000); };
                const area = modal.find('.ike-export-text')[0];
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(text).then(done, () => { area.select(); document.execCommand('copy'); done(); });
                } else {
                    area.select();
                    document.execCommand('copy');
                    done();
                }
            });
            modal.find('.ike-export-file').on('click', () => {
                const a = document.createElement('a');
                a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
                a.download = 'ikariam-' + location.hostname.split('.')[0] + '-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.md';
                document.body.appendChild(a);
                a.click();
                setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
            });
            modal.find('.ike-export-clear').on('click', () => {
                if (confirm('Alle gesammelten Gebäude-, Insel- und Fensterdaten löschen? (Rohstoffe und Handelsrouten bleiben.)')) {
                    this.clear();
                    close();
                }
            });
            $('body').append(modal);
        },
    };

    function fmt2(n) {
        return Number(n).toLocaleString('de-DE');
    }

    // DOM → lesbarer Text: Blöcke als Zeilen, Tabellenzellen mit " | ", versteckte Tooltips weg
    function domText(root) {
        const out = [];
        const BLOCK = /^(DIV|P|LI|UL|OL|TABLE|TBODY|THEAD|TFOOT|H[1-6]|DL|DT|DD|SECTION|FORM|FIELDSET|BR)$/;
        const walk = (n) => {
            if (n.nodeType === 3) {
                out.push(n.nodeValue);
                return;
            }
            if (n.nodeType !== 1) return;
            const tag = n.tagName;
            if (/^(SCRIPT|STYLE|NOSCRIPT|SELECT|OPTION|TEXTAREA|BUTTON|SVG|CANVAS)$/.test(tag)) return;
            const cls = typeof n.className === 'string' ? n.className : '';
            if (/(^|\s)(tooltip|ike-tooltip|ike-buildhelp|ike-pirate-auto|invisible|hidden)(\s|$)/.test(cls)) return;
            if (n.style && n.style.display === 'none') return;
            if (tag === 'TR') {
                out.push('\n');
                Array.from(n.children).forEach((c, i) => {
                    if (i) out.push(' | ');
                    walk(c);
                });
                out.push('\n');
                return;
            }
            if (tag === 'IMG') {
                const t = n.getAttribute('title') || n.getAttribute('alt');
                if (t) out.push(' [' + t + '] ');
                return;
            }
            if (tag === 'INPUT') {
                if (!/hidden|submit|button|image/i.test(n.type) && n.value) out.push(' [' + n.value + '] ');
                return;
            }
            const block = BLOCK.test(tag);
            if (block) out.push('\n');
            n.childNodes.forEach(walk);
            // Ressourcen-Symbole des Spiels sind oft nur CSS-Klassen
            if (tag === 'LI' && /(^|\s)(wood|wine|marble|glass|crystal|sulfur)(\s|$)/.test(cls) && !n.querySelector('.accesshint')) {
                out.push(' (' + cls.match(/wood|wine|marble|glass|crystal|sulfur/)[0] + ')');
            }
            if (block) out.push('\n');
        };
        walk(root);
        return out.join('')
            .replace(/[ \t ]+/g, ' ')
            .replace(/ *\n */g, '\n')
            .replace(/\n{2,}/g, '\n')
            .replace(/(\| )+\|/g, '|')
            .trim();
    }

    // ------------------------------------------------------------------
    // Handy-Ansicht: eigene Oberfläche über dem Spiel (nur auf Touch-Geräten)
    // ------------------------------------------------------------------

    function copyText(text, area) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            return navigator.clipboard.writeText(text).catch(() => fallback());
        }
        return Promise.resolve(fallback());
        function fallback() {
            const el = area || $('<textarea style="position:fixed;left:-9999px">').val(text).appendTo('body')[0];
            el.select();
            document.execCommand('copy');
            if (!area) el.remove();
        }
    }

    // ------------------------------------------------------------------
    // „Problem melden“ auf dem Handy: Beschreibung + Diagnose in die Zwischenablage
    // ------------------------------------------------------------------

    const Report = {
        errors: [],
        taps: [],

        init() {
            W.addEventListener('error', (e) => this.push(this.errors, (e.message || 'Fehler') + (e.filename ? ' @ ' + e.filename.split('/').pop() + ':' + e.lineno : '')));
            W.addEventListener('unhandledrejection', (e) => this.push(this.errors, 'Promise: ' + String(e.reason && (e.reason.message || e.reason))));
            const log = (type) => (e) => {
                const t = e.target;
                const p = e.changedTouches ? e.changedTouches[0] : e;
                this.push(this.taps, type + ' ' + Math.round(p.clientX || 0) + ',' + Math.round(p.clientY || 0) + ' → ' + this.path(t));
            };
            document.addEventListener('touchend', log('touch'), { capture: true, passive: true });
            document.addEventListener('click', log('click'), true);
        },

        push(list, text) {
            list.push(new Date().toTimeString().slice(0, 8) + ' ' + text);
            if (list.length > 15) list.shift();
        },

        path(el) {
            const parts = [];
            for (let e = el, n = 0; e && e.nodeType === 1 && n < 5; e = e.parentElement, n++) {
                let s = e.tagName.toLowerCase();
                if (e.id) s += '#' + e.id;
                const cls = typeof e.className === 'string' ? e.className.trim().split(/\s+/).filter(Boolean).slice(0, 3) : [];
                if (cls.length) s += '.' + cls.join('.');
                parts.unshift(s);
                if (e.id) break;
            }
            return parts.join(' > ');
        },

        rect(el) {
            const r = el.getBoundingClientRect();
            return Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + '×' + Math.round(r.height);
        },

        diagnose() {
            const L = [];
            const vv = W.visualViewport;
            const ik = W.ikariam || {};
            let tpl = null;
            try { tpl = ik.getTemplateData().view; } catch (e) { /* egal */ }
            L.push('Version: ' + (typeof GM_info !== 'undefined' ? GM_info.script.version : '?'));
            L.push('Gerät: ' + navigator.userAgent);
            L.push('Fenster: ' + W.innerWidth + '×' + W.innerHeight + ', dpr ' + W.devicePixelRatio
                + (vv ? ', visualViewport ' + Math.round(vv.width) + '×' + Math.round(vv.height) + ' scale ' + vv.scale.toFixed(2) + ' off ' + Math.round(vv.offsetLeft) + ',' + Math.round(vv.offsetTop) : '')
                + ', scroll ' + W.scrollX + ',' + W.scrollY);
            L.push('Ansicht: ' + (ik.backgroundView ? ik.backgroundView.id : document.body.id) + ' / Fenster ' + (tpl || '–') + ' / ' + location.search);
            L.push('Body: ' + document.body.className);
            L.push('');
            L.push('Offene Fenster:');
            $('.mainContentBox').each(function () {
                const vis = $(this).is(':visible');
                const mc = this.querySelector('.mainContent');
                const sc = this.querySelector('.mainContentScroll');
                L.push('  ' + (vis ? '' : '(versteckt) ') + '#' + this.id + ' ' + Report.rect(this)
                    + (mc ? ' | inhalt ' + mc.scrollWidth + '×' + mc.scrollHeight + ' zoom ' + (mc.style.zoom || 1) : '')
                    + (sc ? ' | scroll ' + Report.rect(sc) + ' top ' + sc.scrollTop : ''));
            });
            const sb = document.getElementById('sidebar');
            if (sb) {
                L.push('Seitenleiste: ' + this.rect(sb) + (document.body.classList.contains('ike-sb-open') ? ' offen' : ' zu') + ' | '
                    + $('#sidebar .accordionContent').map(function () { return (String(this.className).match(/sidebar_\w+/) || ['?'])[0] + ' ' + Report.rect(this); }).get().join('; '));
            }
            const map = document.getElementById('worldmap');
            if (map) L.push('Karte: ' + this.rect(map) + ' transform ' + (map.style.transform || '–') + ' left/top ' + map.style.left + ' ' + map.style.top);
            L.push('');
            L.push('Feste Ebenen (sichtbar):');
            const fixed = [];
            document.querySelectorAll('body *').forEach((el) => {
                if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return;
                const cs = getComputedStyle(el);
                if (cs.position !== 'fixed' || cs.display === 'none' || cs.visibility === 'hidden') return;
                const r = el.getBoundingClientRect();
                if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > W.innerHeight) return;
                fixed.push('  ' + this.path(el) + ' ' + this.rect(el) + ' z ' + cs.zIndex);
            });
            L.push(fixed.slice(0, 25).join('\n') || '  –');
            L.push('');
            L.push('Zu breit (über ' + W.innerWidth + ' px, ohne Karte):');
            const wide = [];
            document.querySelectorAll('body *').forEach((el) => {
                if (el.closest('#worldmap, #scrollcover')) return;
                const r = el.getBoundingClientRect();
                if (r.width > W.innerWidth + 4 && r.height > 0 && getComputedStyle(el).display !== 'none') wide.push([r.width, '  ' + this.path(el) + ' ' + this.rect(el)]);
            });
            L.push(wide.sort((x, y) => y[0] - x[0]).slice(0, 12).map((x) => x[1]).join('\n') || '  –');
            L.push('');
            L.push('Rasterprobe (was liegt oben):');
            [0.25, 0.5, 0.75].forEach((fy) => {
                [0.2, 0.5, 0.8].forEach((fx) => {
                    const x = Math.round(W.innerWidth * fx);
                    const y = Math.round(W.innerHeight * fy);
                    const el = document.elementFromPoint(x, y);
                    L.push('  ' + x + ',' + y + ' → ' + (el ? this.path(el) : '–'));
                });
            });
            L.push('');
            L.push('Letzte Tipper:');
            L.push(this.taps.map((t) => '  ' + t).join('\n') || '  –');
            L.push('Letzte Fehler:');
            L.push(this.errors.map((t) => '  ' + t).join('\n') || '  –');
            // Innerer Aufbau dessen, was gerade offen ist: zeigt, wie die Kästen gebaut sind
            if (sb && document.body.classList.contains('ike-sb-open')) {
                L.push('');
                L.push('Aufbau Seitenleiste:');
                L.push(this.outline(sb, 70));
            }
            const box = $('.mainContentBox:visible').last()[0];
            if (box) {
                L.push('');
                L.push('Aufbau Fenster #' + box.id + ':');
                L.push(this.outline(box, 70));
            }
            return L.join('\n');
        },

        // Kompakter Baum: Element, Lage, auffällige Stile, Text – bis max Zeilen
        outline(root, max) {
            const out = [];
            let hidden = 0;
            const walk = (el, depth) => {
                if (out.length >= max) return;
                if (el.nodeType !== 1 || /^(SCRIPT|STYLE|BR)$/.test(el.tagName)) return;
                const cs = getComputedStyle(el);
                if (cs.display === 'none') { hidden++; return; }
                const r = el.getBoundingClientRect();
                const cls = String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className || '')
                    .split(/\s+/).filter((c) => c && !/^ike-/.test(c)).slice(0, 3).join('.');
                const flags = [];
                if (cs.position !== 'static') flags.push(cs.position + (cs.position === 'absolute' ? ' ' + cs.left + '/' + cs.top : ''));
                if (cs.float !== 'none') flags.push('float ' + cs.float);
                if (/flex|grid|inline/.test(cs.display)) flags.push(cs.display);
                if (cs.overflow !== 'visible') flags.push('ovf ' + cs.overflow);
                if (cs.visibility === 'hidden') flags.push('unsichtbar');
                if (cs.backgroundImage !== 'none') flags.push('bg');
                if (el.scrollWidth > el.clientWidth + 2 && el.clientWidth) flags.push('breiter ' + el.scrollWidth);
                const own = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
                out.push('  '.repeat(depth + 1) + el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (cls ? '.' + cls : '')
                    + ' ' + Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + '×' + Math.round(r.height)
                    + (flags.length ? ' [' + flags.join(', ') + ']' : '') + (own ? ' "' + own.slice(0, 30) + '"' : ''));
                Array.from(el.children).forEach((c) => walk(c, depth + 1));
            };
            walk(root, 0);
            if (out.length >= max) out.push('  … (gekürzt)');
            if (hidden) out.push('  (' + hidden + ' ausgeblendete Elemente)');
            return out.join('\n');
        },

        open() {
            const body = $(`
<div class="ike-m-report">
  <p>Was hakt hier? Kurz beschreiben – der Bericht enthält automatisch, was gerade auf dem Bildschirm ist.</p>
  <textarea class="ike-m-report-text" rows="4" placeholder="z. B. Bauplatz antippen öffnet nichts"></textarea>
  <button class="ike-m-row ike-m-report-copy"><span class="ike-m-row-main">Bericht kopieren</span><span class="ike-m-row-sub">Dann hier im Chat einfügen</span></button>
</div>`);
            // Diagnose vor dem Öffnen des Blatts, damit es nicht selbst darin auftaucht
            const diag = this.diagnose();
            body.find('.ike-m-report-copy').on('click', (e) => {
                const note = body.find('.ike-m-report-text').val().trim();
                const text = 'Problem (Handy-Ansicht): ' + (note || '(ohne Beschreibung)') + '\n\n' + diag;
                const btn = $(e.currentTarget).find('.ike-m-row-main');
                copyText(text).then(() => btn.text('Kopiert ✓'));
            });
            Mobile.sheet('Problem melden', body);
        },
    };

    const Mobile = {
        on: false,
        forceKey: 'ikeMobileForce', // 'on' | 'off' | null (= automatisch)

        detect() {
            const force = localStorage.getItem(this.forceKey);
            if (force === 'on') return true;
            if (force === 'off') return false;
            if (!Settings.enabled('mobile')) return false;
            const coarse = W.matchMedia && W.matchMedia('(pointer: coarse)').matches;
            const small = Math.min(W.screen.width, W.screen.height) < 820;
            return !!(coarse && small);
        },

        init() {
            this.on = this.detect();
            if (!this.on) return;
            document.body.classList.add('ike-mobile');
            document.documentElement.classList.add('ike-mobile');
            this.fixViewport();
            Report.init();
            this.build();
            this.refresh();
            this.initMap();
            setInterval(() => this.refresh(), 5000);
            new MutationObserver(debounce(() => this.fitWindows(), 120)).observe(document.body, { childList: true, subtree: true });
            $(W).on('resize orientationchange', debounce(() => this.fitWindows(), 200));
            // Tippen auf Rohstoff/Ausbau zeigt die Details (Hover gibt es nicht)
            document.addEventListener('click', (e) => {
                const el = e.target.closest && e.target.closest('.ike-m-backdrop .ike-res.ike-tip, .ike-m-backdrop .ike-build.ike-tip');
                if (!el || el.classList.contains('ike-clickable')) return;
                e.stopPropagation();
                e.preventDefault();
                Pop.open(el, $(el).data('ike-tip'), []);
            }, true);
            // Das Spiel scrollt die Seite beim Öffnen von Fenstern – die Seite selbst bleibt immer oben
            const pin = () => {
                if (W.scrollX || W.scrollY) W.scrollTo(0, 0);
                ['container', 'worldview'].forEach((id) => {
                    const el = document.getElementById(id);
                    if (el && (el.scrollTop || el.scrollLeft)) { el.scrollTop = 0; el.scrollLeft = 0; }
                });
            };
            W.addEventListener('scroll', pin, { passive: true });
            document.addEventListener('scroll', pin, { passive: true, capture: true });
            setInterval(pin, 1000);

            // Griff der Seitenleiste: eingeklappt öffnet jeder Tipp, aufgeklappt schließt nur der Griff
            document.addEventListener('click', (e) => {
                const sb = document.getElementById('sidebar');
                if (!sb || !sb.contains(e.target)) return;
                const open = document.body.classList.contains('ike-sb-open');
                if (!open || e.target.closest('.ike-m-grip')) {
                    e.stopPropagation();
                    e.preventDefault();
                    document.body.classList.toggle('ike-sb-open');
                }
            }, true);
            // Insel: Stadt antippen → Info aufklappen
            $(document).on('click', '#worldview .cityLocation, #worldview [id^="js_cityLocation"]', () => {
                setTimeout(() => document.body.classList.add('ike-sb-open'), 250);
            });
            console.log(LOG, 'Handy-Ansicht aktiv');
        },

        // Zoom wieder erlauben, Breite = Gerät
        fixViewport() {
            let meta = document.querySelector('meta[name=viewport]');
            if (!meta) {
                meta = document.createElement('meta');
                meta.name = 'viewport';
                document.head.appendChild(meta);
            }
            // minimum-scale=1: Seite nicht auf Spielbreite herauszoomen; hineinzoomen bleibt möglich
            const want = 'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=5, user-scalable=yes';
            meta.content = want;
            // das Spiel setzt ihn ggf. zurück
            setInterval(() => { if (meta.content !== want) meta.content = want; }, 2000);
        },

        build() {
            const top = $(`
<div class="ike-m-top">
  <div class="ike-m-city">
    <button class="ike-m-prev" aria-label="Vorherige Stadt">‹</button>
    <button class="ike-m-name"></button>
    <button class="ike-m-next" aria-label="Nächste Stadt">›</button>
    <button class="ike-m-close" aria-label="Fenster schließen">✕</button>
  </div>
  <div class="ike-m-res"></div>
</div>`);
            const nav = $(`
<nav class="ike-m-nav">
  <button data-go="city"><b>🏛</b>Stadt</button>
  <button data-go="island"><b>🏝</b>Insel</button>
  <button data-go="world"><b>🌍</b>Welt</button>
  <button data-go="advisors"><b>📜</b>Berater</button>
  <button data-go="more"><b>☰</b>Mehr</button>
</nav>`);
            $('body').append(top, nav);

            top.find('.ike-m-prev').on('click', () => Navigation.step(-1));
            top.find('.ike-m-next').on('click', () => Navigation.step(1));
            top.find('.ike-m-name').on('click', () => this.citiesSheet());
            top.find('.ike-m-res').on('click', () => this.citiesSheet());
            top.find('.ike-m-close').on('click', () => this.closeWindow());
            nav.find('button').on('click', (e) => this.go($(e.currentTarget).data('go')));

            // Wischen über der Kopfzeile wechselt die Stadt
            let x0 = null;
            top.on('touchstart', (e) => { x0 = e.originalEvent.touches[0].clientX; });
            top.on('touchend', (e) => {
                if (x0 === null) return;
                const dx = e.originalEvent.changedTouches[0].clientX - x0;
                x0 = null;
                if (Math.abs(dx) > 70) Navigation.step(dx < 0 ? 1 : -1);
            });
        },

        currentId() {
            const sel = selectedCity();
            return sel ? String(sel.id) : Navigation.currentId;
        },

        refresh() {
            if (!this.on) return;
            const h = $('.ike-m-top').outerHeight();
            if (h) document.documentElement.style.setProperty('--ike-m-top', h + 'px');
            this.advisorAlerts();
            CityStore.snapshot();
            const id = this.currentId();
            const city = Navigation.cities.find((c) => c.id === id);
            $('.ike-m-name').text((city ? city.name : 'Städte') + ' ▾');
            const box = $('.ike-m-res').empty();
            const d = id && CityStore.current(id);
            if (!d) return;
            RES.forEach((r, i) => {
                const ratio = d.max[i] ? d.res[i] / d.max[i] : 0;
                const chip = $('<span class="ike-m-chip">').append(gameIcon(r.name, 16)).append($('<span>').text(fmtNum(d.res[i])));
                if (ratio >= 0.95) chip.addClass('full');
                if (i === 1 && d.wineHours !== Infinity) {
                    if (d.wineHoursSupplied < 2 || d.wineHours < 2) chip.addClass('critical');
                    else if (d.wineHoursSupplied < 24) chip.addClass('full');
                }
                box.append(chip);
            });
            const critical = Navigation.cities.some((c) => {
                const x = CityStore.current(c.id);
                return x && x.wineHoursSupplied < 2;
            });
            $('.ike-m-top').toggleClass('has-critical', critical);
        },

        // Berater-Leiste des Spiels ist ausgeblendet: ihre Warnungen auf den Knopf übertragen
        ADVISORS: [
            ['Städteübersicht & Handel', 'tradeAdvisor', /cities|trade/i],
            ['Militär', 'militaryAdvisor', /military/i],
            ['Forschung', 'researchAdvisor', /research/i],
            ['Diplomatie & Nachrichten', 'diplomacyAdvisor', /diplomacy/i],
            ['Finanzen', 'finances', /finance/i],
        ],

        advisorState(re) {
            let state = '';
            $('#advisors a, #advisors li, #advisors div').each(function () {
                const id = this.id || '';
                if (!re.test(id) && !re.test(this.className)) return;
                const cls = String(this.className);
                if (/alert/i.test(cls)) state = 'alert';
                else if (/active/i.test(cls) && state !== 'alert') state = 'active';
            });
            return state;
        },

        advisorAlerts() {
            let worst = '';
            this.ADVISORS.forEach(([, , re]) => {
                const st = this.advisorState(re);
                if (st === 'alert') worst = 'alert';
                else if (st === 'active' && !worst) worst = 'active';
            });
            $('.ike-m-nav [data-go=advisors]').attr('data-state', worst);
        },

        go(where) {
            const id = this.currentId();
            if (where === 'city') {
                if (isView('city') && !this.windowOpen()) this.buildingsSheet();
                else location.href = '?view=city&cityId=' + id;
            } else if (where === 'island') {
                location.href = '?view=island&cityId=' + id;
            } else if (where === 'world') {
                location.href = '?view=worldmap_iso';
            } else if (where === 'advisors') {
                this.advisorsSheet();
            } else if (where === 'more') {
                this.moreSheet();
            }
        },

        // ---------------- Blätter von unten ----------------

        sheet(title, body) {
            this.closeSheet();
            Tip.hide();
            const s = $(`
<div class="ike-m-backdrop">
  <div class="ike-m-sheet">
    <div class="ike-m-sheet-head"><span></span><button aria-label="Schließen">✕</button></div>
    <div class="ike-m-sheet-body"></div>
  </div>
</div>`);
            s.find('.ike-m-sheet-head span').text(title);
            s.find('.ike-m-sheet-body').append(body);
            s.on('click', (e) => { if (e.target === s[0]) this.closeSheet(); });
            s.find('.ike-m-sheet-head button').on('click', () => this.closeSheet());
            $('body').append(s);
            return s;
        },

        closeSheet() {
            Pop.close();
            $('.ike-m-backdrop').remove();
        },

        citiesSheet() {
            const list = $('<div class="ike-m-cities">');
            const queue = Settings.enabled('navResources') ? buildQueue() : null;
            Navigation.cities.forEach((c) => {
                const item = Navigation.renderCity(c, queue);
                item.off('click').on('click', () => {
                    this.closeSheet();
                    Navigation.changeCity(c.id);
                    setTimeout(() => this.refresh(), 1500);
                });
                list.append(item);
            });
            this.sheet('Meine Städte', list);
        },

        buildingsSheet() {
            const id = this.currentId();
            const data = (Intel.load().buildings || {})[id];
            const body = $('<div class="ike-m-list">');
            if (!data || !data.list.length) {
                body.append($('<p class="ike-m-empty">').text('Noch keine Gebäudedaten – einmal die Stadtansicht laden.'));
            } else {
                const queue = (buildQueue()[cityName(id)] || []);
                data.list.slice().sort((a, b) => a.pos - b.pos).forEach((b) => {
                    const row = $('<button class="ike-m-row">');
                    row.append($('<span class="ike-m-row-main">').text(b.name));
                    let sub = 'Stufe ' + b.level;
                    if (b.upgrading) {
                        const done = b.done || queue[0];
                        sub += ' · Ausbau' + (done ? ' – noch ' + fmtDuration(done - Date.now() / 1000) : '');
                        row.addClass('busy');
                    }
                    row.append($('<span class="ike-m-row-sub">').text(sub));
                    row.on('click', () => {
                        this.closeSheet();
                        openView('?view=' + b.id + '&cityId=' + id + '&position=' + b.pos);
                    });
                    body.append(row);
                });
            }
            this.sheet('Gebäude in ' + cityName(id), body);
        },

        advisorsSheet() {
            const body = $('<div class="ike-m-list">');
            this.ADVISORS.forEach(([label, view, re]) => {
                const st = this.advisorState(re);
                const row = $('<button class="ike-m-row">').append($('<span class="ike-m-row-main">').text(label));
                if (st) row.attr('data-state', st).append($('<span class="ike-m-row-sub">').text(st === 'alert' ? 'Achtung – neue Warnung!' : 'Neuigkeiten'));
                body.append(row.on('click', () => { this.closeSheet(); openView('?view=' + view); }));
            });
            this.sheet('Berater', body);
        },

        moreSheet() {
            const body = $('<div class="ike-m-list">');
            const add = (label, sub, fn) => {
                const row = $('<button class="ike-m-row">').append($('<span class="ike-m-row-main">').text(label));
                if (sub) row.append($('<span class="ike-m-row-sub">').text(sub));
                body.append(row.on('click', () => { this.closeSheet(); fn(); }));
            };
            add('Problem melden', 'Beschreibung + Bildschirm-Diagnose kopieren', () => Report.open());
            if (Settings.enabled('intel')) add('KI-Export', 'Spieldaten kopieren oder speichern', () => Intel.openExport());
            add('Companion-Einstellungen', '', openSettings);
            add('Hafen / Handelsrouten', '', () => RouteJump.open(null));
            add('Desktop-Ansicht', 'Handy-Ansicht auf diesem Gerät ausschalten', () => {
                localStorage.setItem(this.forceKey, 'off');
                location.reload();
            });
            this.sheet('Mehr', body);
        },

        // ---------------- Karte mit dem Finger: verschieben & zoomen ----------------
        // Stadt- und Inselkarte; die Weltkarte lädt ihre Kacheln selbst und bleibt beim Spiel.

        map: { x: 0, y: 0, s: 1, el: null },

        mapEl() {
            if (!isView('city') && !isView('island')) return null;
            return document.getElementById('worldmap');
        },

        initMap() {
            const view = document.getElementById('worldview');
            if (!view) return;
            const scaleKey = 'ikeMobileScale_' + (isView('island') ? 'island' : 'city');
            let touches = null;
            let moved = false;

            const adopt = () => {
                const el = this.mapEl();
                if (!el) return null;
                const m = this.map;
                if (m.el !== el) {
                    m.el = el;
                    const fit = view.clientHeight / Math.max(1, el.offsetHeight);
                    m.s = parseFloat(localStorage.getItem(scaleKey)) || Math.min(1, Math.max(0.4, fit));
                    m.x = 0;
                    m.y = 0;
                    el.style.transformOrigin = '0 0';
                }
                // das Spiel positioniert die Karte über left/top – in unsere Verschiebung übernehmen
                const left = parseFloat(el.style.left) || 0;
                const top = parseFloat(el.style.top) || 0;
                if (left || top) {
                    m.x += left * m.s;
                    m.y += top * m.s;
                    el.style.left = '0px';
                    el.style.top = '0px';
                }
                return el;
            };

            const apply = () => {
                const m = this.map;
                const el = m.el;
                if (!el) return;
                const vw = view.clientWidth;
                const vh = view.clientHeight;
                const w = el.offsetWidth * m.s;
                const h = el.offsetHeight * m.s;
                m.x = w <= vw ? (vw - w) / 2 : Math.min(0, Math.max(vw - w, m.x));
                m.y = h <= vh ? (vh - h) / 2 : Math.min(0, Math.max(vh - h, m.y));
                el.style.transform = 'translate(' + Math.round(m.x) + 'px,' + Math.round(m.y) + 'px) scale(' + m.s.toFixed(3) + ')';
            };

            const pts = (e) => Array.from(e.touches).map((t) => ({ x: t.clientX, y: t.clientY }));

            view.addEventListener('touchstart', (e) => {
                if (!adopt()) return;
                touches = pts(e);
                moved = false;
            }, { passive: true });

            view.addEventListener('touchmove', (e) => {
                if (!touches || !this.map.el) return;
                const now = pts(e);
                const m = this.map;
                if (now.length === 1 && touches.length === 1) {
                    const dx = now[0].x - touches[0].x;
                    const dy = now[0].y - touches[0].y;
                    if (!moved && Math.hypot(dx, dy) < 8) return;
                    m.x += dx;
                    m.y += dy;
                } else if (now.length >= 2 && touches.length >= 2) {
                    const r = view.getBoundingClientRect();
                    const d0 = Math.hypot(touches[0].x - touches[1].x, touches[0].y - touches[1].y);
                    const d1 = Math.hypot(now[0].x - now[1].x, now[0].y - now[1].y);
                    const mx = (now[0].x + now[1].x) / 2 - r.left;
                    const my = (now[0].y + now[1].y) / 2 - r.top;
                    const ns = Math.min(1.5, Math.max(0.3, m.s * d1 / Math.max(1, d0)));
                    m.x = mx - (mx - m.x) * ns / m.s;
                    m.y = my - (my - m.y) * ns / m.s;
                    m.s = ns;
                    localStorage.setItem(scaleKey, String(ns));
                }
                moved = true;
                touches = now;
                e.preventDefault();
                e.stopPropagation();
                apply();
            }, { passive: false, capture: true });

            view.addEventListener('touchend', (e) => {
                touches = e.touches.length ? pts(e) : null;
            }, { passive: true });

            // nach dem Verschieben keinen Klick auf ein Gebäude auslösen
            view.addEventListener('click', (e) => {
                if (moved) {
                    e.stopPropagation();
                    e.preventDefault();
                    moved = false;
                }
            }, true);

            // Startansicht und nach jedem Neuzeichnen durch das Spiel
            const sync = () => { if (adopt()) apply(); };
            setTimeout(sync, 300);
            new MutationObserver(debounce(sync, 200)).observe(view, { childList: true, subtree: false, attributes: false });
            $(W).on('resize orientationchange', debounce(sync, 200));
        },

        // ---------------- Spielfenster bildschirmfüllend ----------------

        windowOpen() {
            return $('.mainContentBox:visible').length > 0;
        },

        closeWindow() {
            const win = $('.mainContentBox:visible').last();
            const btn = win.find('.close, .closeButton, [class*="close"]').filter('a, div, span, button').first();
            if (btn.length) btn.trigger('click');
            else win.hide();
        },

        // Alles, was über den rechten Fensterrand ragt, auf Fensterbreite bringen: Tabellen umbrechen,
        // Kästen begrenzen, schwebende Spalten untereinander. Oben anfangen, damit Kinder neu messen.
        shrinkWide(mc) {
            const limit = mc.getBoundingClientRect().right + 2;
            const set = (el, k, v) => el.style.setProperty(k, v, 'important');
            const walk = (el) => {
                for (const c of el.children) {
                    if (/^(SCRIPT|STYLE|OPTION|SELECT|svg)$/i.test(c.tagName) || c.closest('.tabmenu')) continue;
                    const r = c.getBoundingClientRect();
                    if (r.width && r.right > limit) {
                        const cs = getComputedStyle(c);
                        const tag = c.tagName;
                        if (tag === 'TABLE') {
                            set(c, 'width', '100%'); set(c, 'max-width', '100%'); set(c, 'table-layout', 'auto');
                        } else if (/^(TD|TH)$/.test(tag)) {
                            set(c, 'width', 'auto'); set(c, 'white-space', 'normal');
                        } else if (/^(TR|TBODY|THEAD|TFOOT|COLGROUP|COL)$/.test(tag)) {
                            // folgt der Tabelle
                        } else if (tag === 'IMG') {
                            set(c, 'max-width', '100%'); set(c, 'height', 'auto');
                        } else if (cs.position !== 'absolute' && cs.position !== 'fixed') {
                            set(c, 'max-width', '100%'); set(c, 'box-sizing', 'border-box');
                            if (cs.float !== 'none') set(c, 'float', 'none');
                            if (parseFloat(cs.marginLeft) > 0) set(c, 'margin-left', '0');
                        }
                    }
                    if (c.children.length) walk(c);
                }
            };
            walk(mc);
        },

        fitWindows() {
            if (!this.on) return;
            const open = this.windowOpen();
            $('.ike-m-close').toggle(open);
            const avail = W.innerWidth;
            // Fenster mit ~540 px Breite auslegen und passend verkleinern: Tabellen brechen um,
            // die Schrift bleibt lesbar; was dann noch breiter ist, scrollt seitlich
            const z = Math.min(1, Math.max(0.72, avail / 540));
            $('.mainContentBox .mainContent').each(function () {
                this.style.zoom = z < 1 ? z.toFixed(3) : '';
                this.style.setProperty('width', Math.floor(avail / z) + 'px', 'important');
            });
            $('.mainContentBox:visible .mainContent').each((i, mc) => this.shrinkWide(mc));
            const sb = document.getElementById('sidebar');
            if (sb && !sb.querySelector(':scope > .ike-m-grip')) {
                $('<div class="ike-m-grip"><span class="o">Info & Aktionen ▴</span><span class="c">Info & Aktionen ▾</span></div>').prependTo(sb);
            }
            const hasSb = $('#sidebar .accordionContent').filter(function () { return this.offsetHeight > 0 || this.childElementCount > 0; }).length > 0;
            document.body.classList.toggle('ike-has-sb', hasSb);
            if (!hasSb) document.body.classList.remove('ike-sb-open');
        },
    };

    const Navigation = {
        cities: [],
        currentId: null,
        nav: null,

        init() {
            const rel = W.ikariam?.model?.relatedCityData;
            if (!rel) {
                return;
            }

            this.cities = Object.keys(rel)
                .filter((k) => k.startsWith('city_'))
                .map((k) => rel[k])
                .map((c) => ({
                    id: String(c.id),
                    name: c.name,
                    coords: String(c.coords || '').trim(),
                    good: parseInt(c.tradegood, 10),
                }));

            try {
                this.currentId = String(rel[rel.selectedCity].id);
            } catch (e) {
                this.currentId = null;
            }

            if (this.cities.length === 0) {
                return;
            }

            const withResources = Settings.enabled('navResources');
            if (withResources) {
                CityStore.load();
                CityStore.snapshot();
            }

            this.render();
            this.bindKeys();
            $(W).on('resize', debounce(() => this.dock(), 200));

            if (withResources) {
                // neue Werte übernehmen, sobald das Spiel sie lädt; Zeiten jede Minute auffrischen
                setInterval(() => {
                    if (CityStore.snapshot()) {
                        this.render();
                    }
                }, 5000);
                setInterval(() => this.render(), 60000);
            }
        },

        render() {
            const scrollTop = this.nav ? this.nav.find('.ike-nav-list').scrollTop() : 0;
            $('.ike-nav').remove();

            const current = this.cities.find((c) => c.id === this.currentId);
            const nav = $(`
<div class="ike-nav">
  <div class="ike-nav-head">
    <button class="ike-prev" title="Vorherige Stadt (←)">‹</button>
    <span class="ike-title"></span>
    <button class="ike-next" title="Nächste Stadt (→)">›</button>
    <button class="ike-export" title="Spieldaten für KI exportieren">⧉</button>
    <button class="ike-gear" title="Companion-Einstellungen">⚙</button>
  </div>
  <div class="ike-nav-stats"></div>
  <div class="ike-nav-list"></div>
  <div class="ike-nav-hint">← / → wechselt die Stadt</div>
</div>`);

            nav.toggleClass('collapsed', !!Settings.data.navCollapsed);
            nav.find('.ike-title')
                .text(current ? current.name : 'Städte');
            Tip.attach(nav.find('.ike-title'), { rows: ['Liste ein-/ausklappen'] });
            Tip.attach(nav.find('.ike-prev'), { rows: ['Vorherige Stadt (←)'] });
            Tip.attach(nav.find('.ike-next'), { rows: ['Nächste Stadt (→)'] });
            Tip.attach(nav.find('.ike-gear'), { rows: ['Companion-Einstellungen'] });
            Tip.hide();

            this.renderStats(nav.find('.ike-nav-stats'));
            const list = nav.find('.ike-nav-list');
            const queue = Settings.enabled('navResources') ? buildQueue() : null;
            this.cities.forEach((city) => list.append(this.renderCity(city, queue)));
            if (list.find('.ike-critical').length) {
                nav.addClass('has-critical');
                nav.find('.ike-title').prepend('⚠ ');
            }

            nav.find('.ike-title').on('click', () => {
                Settings.data.navCollapsed = !Settings.data.navCollapsed;
                Settings.save();
                nav.toggleClass('collapsed', Settings.data.navCollapsed);
            });
            nav.find('.ike-prev').on('click', () => this.step(-1));
            nav.find('.ike-next').on('click', () => this.step(1));
            nav.find('.ike-gear').on('click', openSettings);
            if (Settings.enabled('intel')) {
                Tip.attach(nav.find('.ike-export'), { title: 'KI-Export', rows: ['Alle gesammelten Daten deines Spielers als Text für deinen KI-Agenten'] });
                nav.find('.ike-export').on('click', () => Intel.openExport());
            } else {
                nav.find('.ike-export').remove();
            }

            $('body').append(nav);
            this.nav = nav;
            list.scrollTop(scrollTop);
            this.dock();
        },

        renderCity(city, queue) {
            const item = $('<div class="ike-nav-city"><div class="ike-row ike-row-head"></div></div>');
            const head = item.find('.ike-row-head');
            const good = RES[city.good];

            if (good) {
                head.append(gameIcon(good.name, 15));
            }
            const name = $('<span class="ike-name">').text(city.name);
            head.append(name);
            Tip.attach(name, {
                title: city.name + ' ' + city.coords,
                icon: good && good.name,
                rows: good ? [['Luxusgut', good.label]] : [],
            });
            item.toggleClass('active', city.id === this.currentId);
            item.on('click', () => this.changeCity(city.id));

            if (!queue) {
                head.append($('<span class="ike-build">').text(city.coords).css('color', '#8a6a45'));
                return item;
            }

            // Ausbau
            const now = Date.now() / 1000;
            const builds = queue[city.name] || [];
            const build = $('<span class="ike-build">');
            if (builds.length) {
                build.append(gameIcon('time', 12))
                    .append(document.createTextNode(fmtDuration(builds[0] - now) + (builds.length > 1 ? ' (+' + (builds.length - 1) + ')' : '')));
                const rows = [['Fertig in', fmtDuration(builds[0] - now)], ['Fertig um', clock(builds[0])]];
                builds.slice(1).forEach((ts, i) => {
                    if (i === 0) rows.push('-');
                    rows.push([(i + 2) + '. Auftrag fertig', clock(ts)]);
                });
                Tip.attach(build, { title: 'Ausbau', icon: 'time', rows });
            } else {
                build.addClass('idle').text('kein Ausbau');
                Tip.attach(build, { title: 'Ausbau', rows: [{ text: 'In dieser Stadt wird gerade nichts ausgebaut.', cls: 'bad' }] });
            }
            head.append(build);

            // Rohstoffe
            const row = $('<div class="ike-row">');
            const data = CityStore.current(city.id);
            if (!data) {
                row.append($('<span class="ike-nodata">').text('Stadt einmal öffnen, um Rohstoffe zu sehen'));
                item.append(row);
                return item;
            }

            RES.forEach((r, i) => {
                let actions = [];
                const amount = data.res[i];
                const max = data.max[i];
                const ratio = max ? amount / max : 0;
                const perHour = data.perHour[i];
                const cell = $('<span class="ike-res">')
                    .append(gameIcon(r.name, 13))
                    .append(document.createTextNode(fmtNum(amount)));

                const rows = [
                    ['Vorrat', Math.floor(amount).toLocaleString('de-DE') + ' / ' + max.toLocaleString('de-DE')],
                    ['Lager', Math.round(ratio * 100) + ' %', ratio >= 0.95 ? 'bad' : (ratio >= 0.8 ? 'warn' : '')],
                ];
                if (perHour) {
                    rows.push(['Pro Stunde', (perHour > 0 ? '+' : '−') + Math.round(Math.abs(perHour)).toLocaleString('de-DE'),
                        perHour > 0 ? 'good' : 'bad']);
                }
                if (perHour > 0 && max && ratio < 1) {
                    rows.push(['Voll in', fmtDuration((max - amount) / perHour * 3600)]);
                }
                if (ratio >= 0.95) {
                    cell.addClass('full');
                    rows.push({ text: 'Lager voll – Produktion geht verloren!', cls: 'bad' });
                } else if (ratio >= 0.8) {
                    cell.addClass('warn');
                }

                const cityName = (id) => (this.cities.find((c) => c.id === String(id)) || {}).name || id;
                const rIn = data.routes[i].in;
                const rOut = data.routes[i].out;
                if (rIn.length || rOut.length) {
                    rows.push('-');
                    rIn.forEach((r) => rows.push(['Handelsroute von ' + cityName(r.from),
                        '+' + r.amount.toLocaleString('de-DE') + ' um ' + r.hour + ':00', 'good']));
                    rOut.forEach((r) => rows.push(['Handelsroute nach ' + cityName(r.to),
                        '−' + r.amount.toLocaleString('de-DE') + ' um ' + r.hour + ':00']));
                }

                if (i === 1 && (data.wineHours !== Infinity || data.wineHoursSupplied !== Infinity || data.wineOut > 0)) {
                    actions = this.wineStatus(data, cell, item, rows, city);
                }
                if (ratio >= 0.95 && Settings.enabled('helper')) {
                    actions = actions.concat(this.overflowActions(city, i, amount, max));
                }

                if (data.age > 3600) {
                    rows.push('-', { text: 'Hochgerechnet – zuletzt gesehen vor ' + fmtDuration(data.age) });
                }
                const spec = { title: r.label, icon: r.name, rows };
                if (actions.length) {
                    rows.push({ text: 'Klicken für Aktionen', cls: 'ike-click-hint' });
                    cell.addClass('ike-clickable').on('click', (e) => {
                        e.stopPropagation();
                        Pop.open(cell[0], { title: city.name + ': ' + r.label, icon: r.name, rows: rows.filter((x) => !x.cls || x.cls !== 'ike-click-hint') }, actions);
                    });
                }
                Tip.attach(cell, spec);
                row.append(cell);
            });

            item.append(row);
            return item;
        },

        // Wein: Farbe zeigt den Zustand, Details im Tooltip
        wineStatus(data, cell, item, rows, city) {
            const fmt = (n) => Math.round(n).toLocaleString('de-DE');
            const supply = data.wineIn + data.manual - data.wineOut;
            const hasSupply = data.wineIn + data.manual > 0;
            const deficit = data.wineSpendPerDay - supply;

            // Zeitleiste: weitere Lieferungen ohne Route gleichmäßig verteilt, Routen zur Uhrzeit
            const routes = data.routes[1].in.map((r) => ({ hour: r.hour, amount: r.amount }))
                .concat(data.routes[1].out.map((r) => ({ hour: r.hour, amount: -r.amount })));
            const gaps = simulateWine(data.res[1], data.wineSpendPerDay / 24 - data.manual / 24, routes);
            const first = gaps[0];
            const hoursLeft = first ? Math.max(0, (first.from - Date.now()) / 3600000) : Infinity;

            rows.push('-', ['Verbrauch pro Tag', fmt(data.wineSpendPerDay)]);
            if (data.manual) {
                rows.push(['Weitere Lieferungen pro Tag', '+' + fmt(data.manual), 'good']);
            }
            if (data.wineIn || data.manual || data.wineOut) {
                rows.push(['Bilanz pro Tag', (deficit <= 0 ? '+' : '−') + fmt(Math.abs(deficit)), deficit <= 0 ? 'good' : 'bad']);
            }
            if (data.nextWineDelivery) {
                rows.push(['Nächste Lieferung', clock(data.nextWineDelivery / 1000), 'good']);
            }

            if (!first) {
                rows.push(['Wein reicht', 'mehr als 7 Tage', 'good']);
            } else {
                rows.push(['Wein leer', clock(first.from / 1000), hoursLeft < 24 ? 'bad' : 'warn']);
                if (first.to) {
                    rows.push(['Wieder Wein ab', clock(first.to / 1000)]);
                    if (gaps[1]) {
                        rows.push(['Danach wieder leer', clock(gaps[1].from / 1000), 'bad']);
                    }
                }
            }
            if (hasSupply && deficit > 0) {
                rows.push(['Fehlt pro Tag', fmt(deficit), 'bad']);
            }

            // Farbe nach Zeit bis zum ersten Leerlauf
            if (hoursLeft < 2) {
                cell.removeClass('warn full').addClass('critical');
                item.addClass('ike-critical');
                rows.push({ text: 'Kritisch: Der Wein ist in weniger als 2 Stunden leer – dringend nachliefern!', cls: 'bad' });
            } else if (hoursLeft < 24) {
                cell.addClass('full');
            } else if (hoursLeft < 48) {
                cell.addClass('warn');
            }

            if (first && first.to) {
                rows.push({ text: 'Der Wein ist ' + fmtDuration((first.to - first.from) / 1000)
                    + ' lang leer, bevor die nächste Lieferung ankommt.', cls: 'bad' });
            } else if (first && !hasSupply && hoursLeft < 24) {
                rows.push({ text: 'Wein reicht keinen Tag mehr – nachliefern!', cls: 'bad' });
            }
            if (hasSupply && deficit > 0) {
                rows.push({ text: 'Die Lieferungen reichen auf Dauer nicht – es fehlen ' + fmt(deficit) + ' Wein pro Tag.', cls: 'warn' });
            } else if (hasSupply && !first) {
                rows.push({ text: 'Die Lieferungen decken den Verbrauch.', cls: 'good' });
            }

            return Settings.enabled('helper') ? this.wineActions(data, city, deficit, hoursLeft) : [];
        },

        wineActions(data, city, deficit, hoursLeft) {
            const fmt = (n) => Math.round(n).toLocaleString('de-DE');
            const actions = [];
            const routesIn = data.routes[1].in.slice().sort((a, b) => b.amount - a.amount);

            if (deficit > 0) {
                actions.push({ group: 'Handelsroute' });
                if (routesIn.length) {
                    const r = routesIn[0];
                    const amount = roundUp(r.amount + deficit);
                    actions.push({
                        icon: 'wine',
                        label: 'Route aus ' + cityName(r.from) + ' anpassen',
                        hint: fmt(r.amount) + ' → ' + fmt(amount) + ' Wein um ' + r.hour + ':00 (vorausgefüllt, nur noch speichern)',
                        run: () => RouteJump.open(r, amount),
                    });
                } else {
                    actions.push({ label: 'Handelsroute anlegen', hint: 'Hafen öffnen – ' + fmt(deficit) + ' Wein pro Tag fehlen', run: () => RouteJump.open(null) });
                }
            }

            if (hoursLeft < 24) {
                // so viel, dass es mindestens 2 Tage reicht
                const supply = (data.wineIn + data.manual - data.wineOut);
                const want = roundUp(Math.max(data.wineSpendPerDay, data.wineSpendPerDay * 2 - supply * 2 - data.res[1]));
                const need = [0, want, 0, 0, 0];
                const list = donors(city.id, need).slice(0, 3);
                actions.push({ group: 'Wein jetzt schicken (für ~2 Tage: ' + fmt(want) + ')' });
                if (list.length === 0) {
                    actions.push({ label: 'Keine Stadt hat Wein übrig', hint: 'Jede Stadt behält einen Tag Eigenverbrauch', run: () => {} });
                }
                list.forEach((d) => actions.push({
                    icon: 'wine',
                    label: 'Aus ' + d.city.name + ': ' + fmt(d.give[1]) + ' Wein',
                    hint: d.covers ? 'Handelsschiff-Fenster öffnet sich vorausgefüllt' : 'mehr hat die Stadt nicht übrig',
                    run: () => Transport.open(d.city.id, city.id, d.give),
                }));
            }
            return actions;
        },

        // Lager fast voll: Überschuss in die Stadt mit dem meisten Platz schicken
        overflowActions(city, i, amount, max) {
            const fmt = (n) => Math.round(n).toLocaleString('de-DE');
            const give = Math.floor((amount - max * 0.8) / 100) * 100;
            if (give <= 0) return [];
            const targets = this.cities
                .filter((c) => c.id !== city.id && CityStore.data[c.id])
                .map((c) => {
                    const d = CityStore.current(c.id);
                    return { city: c, room: d.max[i] - d.res[i] };
                })
                .filter((t) => t.room > 0)
                .sort((a, b) => b.room - a.room)
                .slice(0, 2);
            if (!targets.length) return [];
            return [{ group: 'Überschuss verschicken' }].concat(targets.map((t) => {
                const n = Math.min(give, Math.floor(t.room / 100) * 100);
                const amounts = [0, 0, 0, 0, 0];
                amounts[i] = n;
                return {
                    icon: RES[i].name,
                    label: fmt(n) + ' nach ' + t.city.name,
                    hint: 'dort ' + fmt(t.room) + ' frei',
                    run: () => Transport.open(city.id, t.city.id, amounts),
                };
            }));
        },

        // Kopfzeile: Gold und freie Handelsschiffe (sofern das Spiel sie liefert)
        renderStats(box) {
            const m = W.ikariam?.model || {};
            const fmt = (n) => Math.floor(Number(n)).toLocaleString('de-DE');
            const parts = [];
            const g = goldNow();
            if (g !== undefined) {
                const gold = $('<span class="ike-res">').append(gameIcon('gold', 13)).append(document.createTextNode(fmtNum(g)));
                const rows = [['Gold', fmt(g)]];
                if (m.income !== undefined) rows.push(['Einnahmen pro Stunde', fmt(m.income)]);
                if (m.upkeep !== undefined) rows.push(['Unterhalt pro Stunde', fmt(m.upkeep)]);
                Tip.attach(gold, { title: 'Gold', icon: 'gold', rows });
                parts.push(gold);
            }
            // Kopfleiste des Spiels zuerst, das Modell ist dort oft 0
            const num = (sel, fallback) => {
                const t = $(sel).first().text().replace(/[^\d]/g, '');
                return t !== '' ? parseInt(t, 10) : (Number(fallback) || 0);
            };
            const maxShips = num('#js_GlobalMenu_maxTransporters', m.maxTransporters);
            const freeShips = num('#js_GlobalMenu_freeTransporters', m.freeTransporters);
            const maxFreight = num('#js_GlobalMenu_maxFreighters', m.maxFreighters);
            const freeFreight = num('#js_GlobalMenu_freeFreighters', m.freeFreighters);
            if (maxShips > 0) {
                const free = freeShips;
                const ships = $('<span class="ike-res">').text('⛵ ' + free + ' / ' + maxShips);
                if (free === 0) ships.addClass('warn');
                const rows = [['Frei', fmt(free)], ['Gesamt', fmt(maxShips)]];
                if (maxFreight) rows.push('-', ['Frachtschiffe frei', fmt(freeFreight) + ' / ' + fmt(maxFreight)]);
                Tip.attach(ships, { title: 'Handelsschiffe', rows });
                parts.push(ships);
            }
            if (!parts.length) {
                box.remove();
                return;
            }
            parts.forEach((p) => box.append(p));
        },

        // bündig an den unteren Bildschirmrand, Höhe an das Fenster anpassen
        dock() {
            if (this.nav) {
                this.nav.css({ bottom: 0, maxHeight: Math.max(160, window.innerHeight - 120) + 'px' });
            }
        },

        bindKeys() {
            document.addEventListener('keydown', (e) => {
                const t = e.target;
                if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) {
                    return;
                }
                if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement
                    || t instanceof HTMLSelectElement || t.isContentEditable) {
                    return;
                }
                if (e.key === 'ArrowLeft') {
                    this.step(-1);
                } else if (e.key === 'ArrowRight') {
                    this.step(1);
                }
            });
        },

        step(dir) {
            const n = this.cities.length;
            let idx = this.cities.findIndex((c) => c.id === this.currentId);
            if (idx < 0) {
                idx = dir > 0 ? -1 : 0;
            }
            this.changeCity(this.cities[(idx + dir + n) % n].id);
        },

        changeCity(id) {
            this.currentId = id;
            $('#js_cityIdOnChange').val(id);
            $('#changeCityForm').trigger('submit');
            this.render();
        },
    };

    // ------------------------------------------------------------------
    // Modul: Inselansicht
    // ------------------------------------------------------------------

    const Island = {
        reportsLoaded: false,

        lastCombats() {
            if (!this.reportsLoaded) {
                Reports.load();
                this.reportsLoaded = true;
            }
            const last = {};
            Object.values(Reports.data).forEach((c) => {
                const id = c.targetCity && c.targetCity.id;
                if (id && (!last[id] || c.time > last[id].time)) {
                    last[id] = c;
                }
            });
            return last;
        },

        // Wird bei jeder DOM-Änderung (entprellt) und jede Minute aufgerufen; tut nur etwas,
        // wenn eine Inselansicht im DOM ist, und nur dort, wo sich etwas geändert hat.
        apply() {
            const locations = $('.cityLocation:not(.cityLocationScroll)');
            if (locations.length === 0) {
                return;
            }

            let screen;
            try {
                screen = W.ikariam.getScreen().data;
            } catch (e) {
                return;
            }
            if (!screen || !screen.cities) {
                return;
            }

            const scores = screen.avatarScores || {};
            const combats = this.lastCombats();

            locations.each(function () {
                const pos = this.id.replace('cityLocation', '');
                const city = screen.cities[pos];
                const scroll = $('#cityLocation' + pos + 'Scroll');
                const titleScroll = $('#js_cityLocation' + pos + 'TitleScroll');
                const title = $('#js_cityLocation' + pos + 'TitleText');

                if (!city || city.type !== 'city' || scroll.length === 0 || titleScroll.length === 0 || title.length === 0) {
                    return;
                }

                const score = scores[city.ownerId];
                const combat = combats[city.id];
                const combatSec = combat ? (Date.now() - combat.time.getTime()) / 1000 : 0;
                const combatAge = combat ? fmtShort(combatSec) : '';
                const key = JSON.stringify([city.id, city.level, city.ownerName, city.ownerAllyTag, city.state,
                    city.hasTreaties, score && score.place, combat && combat.result, combatAge,
                    Settings.relation(city)]);

                const center = titleScroll.find('.center').first();
                if (scroll.attr('data-ike') === key && center.children('.ike-caption').length) {
                    return;
                }
                scroll.attr('data-ike', key).css('overflow', 'visible');
                scroll.children('.ike-sub').remove();
                titleScroll.find('.ike-level, .ike-owner, .ike-badge, .ike-caption, .ike-marks').remove();

                // Allianz-Badge vorne im Schild, Stufe hinter dem Namen (wie "Wald (6)")
                if (city.ownerAllyTag) {
                    const badge = $('<span class="ike-badge">').text(city.ownerAllyTag);
                    const rel = RELATION[Settings.relation(city)];
                    const badgeRows = [['Allianz', city.ownerAllyTag]];
                    if (rel) {
                        badge.css({ color: '#fff', background: rel.color, borderColor: 'rgba(0,0,0,.35)' });
                        badgeRows.push(['Beziehung', rel.label]);
                    }
                    Tip.attach(badge, { rows: badgeRows });
                    title.before(badge);
                }
                if (city.level) {
                    title.after($('<span class="ike-level">').text(' (' + city.level + ')'));
                }

                // Spielername ohne eigenes Brett unter dem Schild
                const caption = $('<div class="ike-caption">').append($('<span>').text(city.ownerName || ''));
                const rows = [];
                if (city.ownerAllyTag) {
                    rows.push(['Allianz', city.ownerAllyTag]);
                    const rel = RELATION[Settings.relation(city)];
                    if (rel) {
                        rows.push(['Beziehung', rel.label, Settings.relation(city) === 'enemy' ? 'bad' : 'good']);
                    }
                }
                if (score && score.place) {
                    caption.append($('<span class="ike-place">').text(' · #' + score.place));
                    rows.push(['Highscore', 'Platz ' + score.place], '-',
                        ['Baumeister', score.building_score_main],
                        ['Forscher', score.research_score_main],
                        ['Militär', score.army_score_main],
                        ['Handel', score.trader_score_secondary]);
                }

                // Symbole am rechten Schildrand (wie die Friedenstaube des Spiels)
                const marks = $('<div class="ike-marks">').toggleClass('after-icon', !!city.state);
                if (combat || Number(city.hasTreaties)) {
                    rows.push('-');
                }
                if (combat) {
                    const won = combat.result === 'green';
                    const mark = $('<span class="ike-mark">').addClass(combat.result).text('⚔ ' + combatAge);
                    Tip.attach(mark, { title: 'Letzter Kampf', rows: [['Vor', fmtDuration(combatSec)], ['Ergebnis', won ? 'gewonnen' : 'verloren', won ? 'good' : 'bad']] });
                    marks.append(mark);
                    rows.push(['Letzter Kampf', 'vor ' + fmtDuration(combatSec) + (won ? ', gewonnen' : ', verloren'), won ? 'good' : 'bad']);
                }
                if (Number(city.hasTreaties)) {
                    const mark = $('<span class="ike-mark treaty">').text('KGA');
                    Tip.attach(mark, { rows: [{ text: 'Kulturgüterabkommen besteht', cls: 'good' }] });
                    marks.append(mark);
                    rows.push({ text: 'Kulturgüterabkommen besteht', cls: 'good' });
                }

                Tip.attach(caption, { title: city.ownerName, rows });
                center.append(caption);
                if (marks.children().length) {
                    center.append(marks);
                }

                // Urlaubsmodus zusätzlich leicht abblenden (Symbol zeigt das Spiel selbst)
                $(this).add(scroll).toggleClass('ike-faded', city.state === 'vacation');

                if (scroll.hasClass('can_be_entered') && !scroll.data('ike-click')) {
                    scroll.data('ike-click', true).on('click', () => {
                        location.href = location.origin + '/?view=city&cityId=' + city.id;
                    });
                }
            });
        },
    };

    // ------------------------------------------------------------------
    // Modul: Weltkarte
    // ------------------------------------------------------------------

    const Worldmap = {
        bound: false,

        // Koordinaten der aktuell gewählten eigenen Stadt, z. B. "[51:49]" -> {x: 51, y: 49}
        origin() {
            const rel = W.ikariam?.model?.relatedCityData;
            const sel = rel && rel[rel.selectedCity];
            const m = sel && String(sel.coords).match(/(\d+)\s*:\s*(\d+)/);
            return m ? { x: +m[1], y: +m[2], name: sel.name } : null;
        },

        // Reisezeit ergänzt den Tooltip der Insel (title des Spiels)
        bindTravelTime() {
            if (this.bound) {
                return;
            }
            this.bound = true;
            $(document).on('mouseenter', '.islandTile', (e) => {
                const tile = e.currentTarget;
                const base = tile.dataset.ikeTitle || tile.getAttribute('title') || '';
                tile.dataset.ikeTitle = base;
                const m = base.match(/\[(\d+)\s*:\s*(\d+)\]/);
                const from = this.origin();
                if (!m || !from) {
                    return;
                }
                const dx = +m[1] - from.x;
                const dy = +m[2] - from.y;
                const dist = Math.sqrt(dx * dx + dy * dy);
                // Ikariam: 20 Minuten pro Feld Entfernung, auf derselben Insel 10 Minuten (Handelsschiff)
                const sec = dist === 0 ? 600 : dist * 1200;
                tile.setAttribute('title', base
                    + '\nEntfernung von ' + from.name + ': ' + dist.toLocaleString('de-DE', { maximumFractionDigits: 1 })
                    + '\nHandelsschiff ca. ' + fmtDuration(sec));
            });
        },

        apply() {
            if (!isView('worldmap_iso')) {
                return;
            }
            this.bindTravelTime();
            $('.cities').each(function () {
                $(this).parent().toggleClass('ike-empty-island', this.innerText.trim() === '0');
            });
            // Das Spiel setzt am Fahnen-Element "own" (blaue Fahne) bzw. "ally" (grüne Fahne);
            // wir lassen die ganze Insel in der Fahnenfarbe leuchten.
            $('.islandTile').each(function () {
                const owner = this.querySelector('.ownerState');
                const cls = owner ? owner.className : '';
                $(this).toggleClass('ike-tile-own', /\bown\b/.test(cls))
                    .toggleClass('ike-tile-ally', /\bally\b/.test(cls) && !/\bown\b/.test(cls));
            });
            $('.ike-own-island').removeClass('ike-own-island');
        },
    };

    // ------------------------------------------------------------------
    // Modul: Kampfberichte
    // ------------------------------------------------------------------

    const Reports = {
        storageKey: 'IkariamCombatReportDB',
        data: {},

        init() {
            this.load();
            const controller = W.ikariam?.controller;
            if (!controller || typeof controller.executeAjaxRequest !== 'function') {
                console.warn(LOG, 'executeAjaxRequest nicht gefunden – Kampfberichte deaktiviert');
                return;
            }

            const original = controller.executeAjaxRequest;
            const self = this;
            controller.executeAjaxRequest = function (url, callback, data, async) {
                try {
                    self.onRequest(String(url));
                } catch (e) {
                    console.error(LOG, e);
                }
                return original.call(this, url, callback, data, async);
            };
        },

        parseDate(str) {
            if (str instanceof Date) {
                return str;
            }
            if (!String(str).includes('T')) {
                str = String(str).replace(/([0-9]{2})\.([0-9]{2})\.([0-9]{4})/, (m, d, mo, y) => y + '-' + mo + '-' + d);
            }
            return new Date(Date.parse(str));
        },

        load() {
            let raw = null;
            try {
                raw = JSON.parse(localStorage.getItem(this.storageKey));
            } catch (e) {
                raw = null;
            }
            this.data = {};
            const maxAge = 5 * 24 * 3600 * 1000;
            Object.entries(raw || {}).forEach(([id, c]) => {
                const time = this.parseDate(c.time);
                if (Date.now() - time.getTime() <= maxAge) {
                    this.data[id] = { ...c, id: parseInt(id, 10), time };
                }
            });
        },

        save() {
            localStorage.setItem(this.storageKey, JSON.stringify(this.data));
        },

        onRequest(url) {
            const params = new URLSearchParams(url.replace(/^[^?]*\?/, ''));
            const view = params.get('view');
            const tab = params.get('activeTab');

            if (view === 'militaryAdvisorCombatList' && (tab === 'tab_militaryAdvisorCombatList' || tab === 'combatReports')) {
                $('#combatList').remove();
                this.waitFor('#combatList').then((el) => this.parseCombatList($(el)));
            } else if (view === 'cityDetails' && params.has('destinationCityId')) {
                const cityId = parseInt(params.get('destinationCityId'), 10);
                $('#sidebar').remove();
                this.waitFor('#sidebar').then(() => this.showCityCombats(cityId));
            }
        },

        waitFor(selector) {
            return new Promise((resolve) => {
                const found = document.querySelector(selector);
                if (found) {
                    resolve(found);
                    return;
                }
                const observer = new MutationObserver(() => {
                    const el = document.querySelector(selector);
                    if (el) {
                        observer.disconnect();
                        resolve(el);
                    }
                });
                observer.observe(document.documentElement, { childList: true, subtree: true });
                setTimeout(() => observer.disconnect(), 15000);
            });
        },

        parseCombatList(html) {
            const self = this;
            html.find('tr.green, tr.red').addBack('tr.green, tr.red').each(function () {
                const row = $(this);
                const input = row.find('td:nth-of-type(1) input').attr('name');
                const cityLink = row.find('td:nth-of-type(5) a').attr('href');
                const playerLink = row.find('td:nth-of-type(6) a');
                if (!input || !cityLink || playerLink.length === 0) {
                    return;
                }

                const id = parseInt(input.replace(/\D/g, ''), 10);
                const m = row.find('td:nth-of-type(5)').text().trim().match(/(.*) (\[.*])/s);
                if (!m || self.data[id]) {
                    return;
                }

                self.data[id] = {
                    id,
                    time: self.parseDate(row.find('td:nth-of-type(3)').text().trim()),
                    targetCity: { id: parseInt(cityLink.replace(/.*cityId=/, ''), 10), name: m[1], coords: m[2] },
                    targetPlayer: {
                        id: parseInt(playerLink.attr('href').replace(/.*avatarId=/, ''), 10),
                        name: row.find('td:nth-of-type(6)').text().trim(),
                    },
                    result: row.hasClass('green') ? 'green' : 'red',
                };
            });
            this.save();
        },

        showCityCombats(cityId) {
            const actions = $('#sidebar .accordionItem .cityactions');
            if (actions.length === 0) {
                return;
            }
            const combats = Object.values(this.data)
                .filter((c) => c.targetCity.id === cityId)
                .sort((a, b) => b.time - a.time)
                .slice(0, 5);

            const box = $('<div style="clear: both"><table class="table01 dotted" style="width: 98%; margin-bottom: -10px;"><thead><tr><th class="left">Letzte Kämpfe</th></tr></thead><tbody></tbody></table></div>');
            const body = box.find('tbody');

            combats.forEach((c) => {
                const row = $('<tr><td class="left" style="cursor: pointer"></td></tr>').addClass(c.result);
                row.find('td').text(c.time.toLocaleString('de-DE')).on('click', () => {
                    W.ajaxHandlerCall('?view=militaryAdvisorReportView&combatId=' + c.id + '&activeTab=combatReports');
                    return false;
                });
                body.append(row);
            });

            if (combats.length === 0) {
                body.append('<tr><td class="left"><i>Keine Berichte gefunden …</i></td></tr>');
            }

            actions.parent().append(box);
        },
    };

    // ------------------------------------------------------------------
    // Kampfbericht als JSON: Zusammenfassung und alle Runden der Detailansicht
    // ------------------------------------------------------------------

    const CombatExport = {
        busy: false,
        RES: { Gold: 'gold', Baumaterial: 'wood', Holz: 'wood', Wein: 'wine', Marmor: 'marble', Kristallglas: 'crystal', Schwefel: 'sulfur' },

        // Knöpfe in Zusammenfassung und Detailansicht einsetzen
        inject() {
            // Knopf in den Absatz des Kampfberichtskonverters, damit das Layout des Spiels (zwei Knöpfe) bleibt
            $('#troopsReport, .round_nav').each((i, el) => {
                const view = $(el).is('.round_nav') ? $(el).parent() : $(el);
                if (view.find('.ike-cx').length) return;
                const id = this.idFrom(view.find('a[href*="detailedCombatId="], a[href*="militaryReportExport"]').attr('href'));
                const conv = view.find('a[href*="militaryReportExport"]').first();
                if (!id || !conv.length) return;
                conv.after(this.button(id));
            });
        },

        button(id) {
            const a = $('<a class="button ike-cx" href="#" style="margin-left: 6px;">Exportieren ▾</a>');
            a.on('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!this.busy) this.menu(id, a);
                return false;
            });
            return a;
        },

        idFrom(href) {
            const m = String(href || '').match(/(?:detailedCombatId|combatId)=(\d+)/);
            return m ? parseInt(m[1], 10) : null;
        },

        num(s) {
            const m = String(s || '').replace(/\./g, '').match(/-?\d+/);
            return m ? parseInt(m[0], 10) : null;
        },

        // "10.12.2026 9:22:13" → ISO mit Zeitzone des Browsers
        date(s) {
            const m = String(s || '').match(/(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
            if (!m) return null;
            const d = new Date(+m[3], m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0));
            const off = -d.getTimezoneOffset();
            const pad = (n) => String(Math.abs(n)).padStart(2, '0');
            return m[3] + '-' + pad(m[2]) + '-' + pad(m[1]) + 'T' + pad(m[4]) + ':' + m[5] + ':' + (m[6] || '00')
                + (off >= 0 ? '+' : '-') + pad(Math.trunc(off / 60)) + ':' + pad(off % 60);
        },

        unitId(el) {
            const m = String($(el).attr('class') || '').match(/(?:^|\s)s(\d+)(?:\s|$)/);
            return m ? parseInt(m[1], 10) : null;
        },

        text(el) {
            return $(el).clone().find('script, .tooltip').remove().end().text().replace(/\s+/g, ' ').trim();
        },

        // "Blackbird[A T]" → { name, alliance }
        player(s) {
            const m = String(s).trim().match(/^(.*?)\s*\[([^\]]*)\]$/);
            return m ? { name: m[1], alliance: m[2] } : { name: String(s).trim(), alliance: null };
        },

        // „X aus Y“-Zeile der Zusammenfassung
        party(el, units) {
            const span = $(el).find('span').first();
            const link = span.find('a').attr('href') || '';
            const raw = this.text(span);
            const m = raw.match(/^(.*) aus (.*)$/);
            const names = (m ? m[1] : raw).split(/\s*,\s*/).filter(Boolean);
            return {
                players: names.map((n) => this.player(n)),
                city: m ? m[2] : null,
                cityId: this.num((link.match(/cityId=(\d+)/) || [])[1]),
            };
        },

        parseSummary(root, units) {
            const out = { armies: [] };
            const h = root.find('h3.header').first();
            out.title = this.text(h.clone().find('.date').remove().end());
            out.time = this.date(h.find('.date').text());
            out.attacker = this.party(root.find('.attacker').first());
            out.defender = this.party(root.find('.defender').first());
            out.lastRound = this.num(root.find('h5').first().text());

            // Kopfzeilen mit Einheiten, danach je Spieler Anzahl und Verluste
            let header = [];
            root.find('table.militaryList tr').each((i, tr) => {
                const row = $(tr);
                const armies = row.find('td .army');
                if (armies.length) {
                    header = armies.toArray().map((a) => {
                        const id = this.unitId(a);
                        const name = this.text($(a).find('.tooltip'));
                        if (id && name) units[id] = name;
                        return id;
                    });
                    return;
                }
                const first = row.find('td.firstCol');
                if (!first.length) return;
                const side = first.hasClass('attackerLine') ? 'attacker' : first.hasClass('defenderLine') ? 'defender' : null;
                let army = out.armies.find((a) => a.side === side && a.player === this.text(first));
                if (!army) {
                    army = { side, player: this.text(first), units: [] };
                    out.armies.push(army);
                }
                const cells = first.nextAll('td').toArray();
                let col = 0;
                for (let k = 0; k < cells.length && col < header.length; k++) {
                    const c = $(cells[k]);
                    if (c.hasClass('numbers')) {
                        const lost = Math.abs(this.num($(cells[k + 1]).text()) || 0);
                        const count = this.num(c.text());
                        if (header[col]) army.units.push({ unitId: header[col], count, lost, before: count + lost });
                        k++;
                    }
                    col++;
                }
            });

            const res = root.find('.result').first();
            out.winners = this.text(res.find('.winners')).replace(/^[^:]*:\s*/, '').split(/\s*,\s*/).filter(Boolean);
            out.losers = this.text(res.find('.losers')).replace(/^[^:]*:\s*/, '').split(/\s*,\s*/).filter(Boolean);
            out.loot = {};
            res.find('ul.resources li').each((i, li) => {
                const label = $(li).find('img').attr('title') || $(li).find('img').attr('alt') || 'res' + i;
                out.loot[this.RES[label] || label] = this.num($(li).text());
            });
            out.messages = res.children('div').not('.headline').toArray()
                .map((d) => this.text($(d).clone().find('ul').remove().end())).filter(Boolean);
            return out;
        },

        // registerMouseOver("11_21_1", "<h2>…</h2><p>…</p>") aus den Scripts der Rundenansicht
        tooltips(root) {
            const map = {};
            const src = root.find('script').toArray().map((s) => s.textContent).join('\n');
            const re = /registerMouseOver\(\s*"([^"]+)"\s*,\s*"((?:[^"\\]|\\.)*)"/g;
            let m;
            while ((m = re.exec(src))) {
                let html = m[2];
                try { html = JSON.parse('"' + html + '"'); } catch (e) { /* roh lassen */ }
                const box = $('<div>').html(html);
                const info = { title: this.text(box.find('h2')), lines: {} };
                box.find('p').each((i, p) => {
                    const t = this.text(p);
                    const kv = t.match(/^([^:]+):\s*(.*)$/);
                    if (kv) info.lines[kv[1].trim()] = kv[2].trim();
                    else if (t) (info.notes = info.notes || []).push(t);
                });
                map[m[1]] = info;
            }
            return map;
        },

        slot(el, tips, units) {
            const s = $(el);
            const id = (s.attr('id') || '').replace(/^slot/, '');
            const unitId = this.unitId(s);
            const nums = this.text(s.find('.number')).match(/(\d+)\s*\(-?(\d+)\)/) || [];
            const tip = tips[id] || { lines: {} };
            const t = (tip.title || '').match(/^(.*?)\s*\((.*)\)$/);
            if (t && unitId) units[unitId] = t[1];
            const pct = (k) => (tip.lines[k] != null ? this.num(tip.lines[k]) : null);
            const out = {
                unitId,
                owner: t ? t[2] : null,
                count: this.num(nums[1]),
                lost: this.num(nums[2]) || 0,
                hp: pct('Hitpoints') ?? pct('Trefferpunkte'),
            };
            if (s.find('.ammo').length || tip.lines.Munition) out.ammo = pct('Munition');
            Object.entries(tip.lines).forEach(([k, v]) => {
                if (!/^(Hitpoints|Trefferpunkte|Munition|Verluste)$/.test(k)) (out.extra = out.extra || {})[k] = v;
            });
            return out;
        },

        side(view, field, reserve, tips, units) {
            const out = { field: {}, reserve: [], players: [] };
            view.find(field + ' .location').each((i, loc) => {
                const line = String(loc.className).split(/\s+/).filter((c) => c && !/^(location|small|big)$/.test(c))[0] || 'line' + i;
                const slots = $(loc).children('.slot');
                const list = [];
                slots.each((pos, el) => {
                    if (!$(el).hasClass('empty')) list.push({ pos, ...this.slot(el, tips, units) });
                });
                out.field[line] = { slots: slots.length, units: list };
            });
            view.find(reserve + ' .units').find('*').filter((i, el) => this.unitId(el)).each((i, el) => {
                const u = $(el);
                const nums = this.text(u.find('.number, .amount').first().length ? u.find('.number, .amount').first() : u).match(/\d[\d.]*/g) || [];
                out.reserve.push({ unitId: this.unitId(el), count: this.num(nums[0]) });
            });
            return out;
        },

        parseRound(view, units) {
            const tips = this.tooltips(view);
            const head = view.find('.round_nav .headline_big').first();
            const rn = this.text(head).match(/(\d+)\s*\/\s*(\d+)/) || [];
            const out = {
                round: this.num(rn[1]),
                of: this.num(rn[2]),
                time: this.date(this.text(head.closest('td'))),
                battlefield: (String(view.find('#battlefield').attr('class') || '').match(/battlefield_(\S+)/) || [])[1] || null,
                attacker: this.side(view, '#fieldAttacker', '#resAttacker', tips, units),
                defender: this.side(view, '#fieldDefender', '#resDefender', tips, units),
            };
            view.find('table.container_morale').each((i, t) => {
                const tbl = $(t);
                const side = tbl.find('th.atter').length ? 'attacker' : tbl.find('th.deffer').length ? 'defender' : null;
                if (!side) return;
                out[side].players = tbl.find('tr').has('td.avatarName').toArray().map((tr) => {
                    const r = $(tr);
                    const size = this.text(r.find('.militarySize')).match(/(\d+)\s*\(-?(\d+)\)/) || [];
                    const tipId = (r.find('.militaryMorale').attr('id') || '').replace(/^slot/, '');
                    const tip = tips[tipId];
                    return {
                        ...this.player(this.text(r.find('.avatarName'))),
                        units: this.num(size[1]),
                        lost: this.num(size[2]) || 0,
                        morale: this.num(r.find('.morale').text()),
                        moraleNotes: tip ? (tip.notes || []).concat(Object.entries(tip.lines).map(([k, v]) => k + ': ' + v)) : [],
                    };
                });
            });
            out.events = view.find('.container_events').children('div').toArray().map((d) => {
                const e = $(d);
                return {
                    time: this.date(e.find('.bold').first().text()),
                    text: this.text(e.find('.description')),
                    units: e.find('ul.unitlist li').toArray().map((li) => ({ unitId: this.unitId(li), count: this.num($(li).find('.amount').text()) })),
                };
            });
            return out;
        },

        // ---- Ablauf: Ansichten nacheinander über das Spiel öffnen ----

        sleep(ms) {
            return new Promise((r) => setTimeout(r, ms));
        },

        // wartet auf ein neues Element (alte sind vorher markiert)
        async open(url, selector, test) {
            $(selector).attr('data-ike-old', '1');
            W.ajaxHandlerCall(url);
            const end = Date.now() + 20000;
            while (Date.now() < end) {
                await this.sleep(150);
                const el = $(selector).not('[data-ike-old]').filter((i, e) => !test || test($(e))).first();
                if (el.length) {
                    await this.sleep(100);
                    return el;
                }
            }
            throw new Error('Zeitüberschreitung beim Laden von ' + url);
        },

        // Auswahl unter dem Knopf: anzeigen/kopieren oder an ika-tools senden
        menu(id, btn) {
            $('.ike-menu').remove();
            const conn = IkaTools.get();
            const menu = $(`
<div class="ike-menu">
  <div class="ike-menu-item ike-mx-copy"><b>Kopieren oder speichern</b><small>Bericht mit allen Runden als JSON anzeigen</small></div>
  <div class="ike-menu-item ike-mx-ikt"><b>An ika-tools senden</b><small></small></div>
</div>`);
            const ikt = menu.find('.ike-mx-ikt');
            if (conn.token) {
                ikt.find('small').text('Verbunden als ' + (conn.user || '?') + ' · sichtbar: ' + IkaTools.VIS[IkaTools.visibility()]);
            } else {
                ikt.addClass('disabled').find('small').html('Nicht verbunden – <u>in den Einstellungen verbinden</u>');
            }
            const close = () => { menu.remove(); $(document).off('mousedown.ikemenu touchstart.ikemenu'); };
            menu.find('.ike-mx-copy').on('click', () => { close(); this.run(id, btn, 'show'); });
            ikt.on('click', () => {
                close();
                if (IkaTools.get().token) this.run(id, btn, 'ikatools');
                else openSettings('ikatools');
            });
            const off = btn.offset();
            menu.css({ left: Math.max(4, Math.min(off.left, $(window).width() - 270)), top: off.top + btn.outerHeight() + 4 }).appendTo('body');
            setTimeout(() => $(document).on('mousedown.ikemenu touchstart.ikemenu', (e) => {
                if (!$(e.target).closest('.ike-menu').length) close();
            }), 0);
        },

        async run(id, btn, action) {
            if (this.busy) return;
            this.busy = true;
            const label = btn.text();
            const status = (t) => btn.text(t);
            const units = {};
            try {
                const base = '?view=militaryAdvisorReportView&combatId=' + id + '&activeTab=combatReports';
                status('Lese Zusammenfassung …');
                const hasId = (e) => e.find('a[href*="detailedCombatId=' + id + '&"], a[href*="combatId=' + id + '"]').length > 0;
                const sumView = await this.open(base, '#troopsReport', hasId);
                const summary = this.parseSummary(sumView, units);
                let detail = sumView.find('a[href*="militaryAdvisorDetailedReportView"]').attr('href')
                    || '?view=militaryAdvisorDetailedReportView&combatRound=1&detailedCombatId=' + id + '&activeTab=combatReports';

                const rounds = [];
                for (let r = 1, total = 1; r <= total; r++) {
                    status('Lese Runde ' + r + (total > 1 ? ' / ' + total : '') + ' …');
                    await this.sleep(400);
                    const url = detail.replace(/combatRound=\d*/, 'combatRound=' + r);
                    const nav = await this.open(url, '.round_nav', (e) => new RegExp('(^|\\D)' + r + '\\s*/\\s*\\d+').test(e.find('.headline_big').text()));
                    const round = this.parseRound(nav.parent(), units);
                    rounds.push(round);
                    total = round.of || r;
                }

                status('Zurück …');
                await this.sleep(300);
                await this.open(base, '#troopsReport', hasId).catch(() => null);

                const data = {
                    schema: 'ikariam-combat/1',
                    exportedAt: new Date().toISOString(),
                    server: location.hostname,
                    world: location.hostname.split('.')[0],
                    combatId: id,
                    title: summary.title,
                    time: summary.time,
                    attacker: summary.attacker,
                    defender: summary.defender,
                    result: { winners: summary.winners, losers: summary.losers, loot: summary.loot, messages: summary.messages },
                    rounds: rounds.length,
                    final: summary.armies,
                    units,
                    roundDetails: rounds,
                };
                if (action === 'ikatools') {
                    status('Sende an ika-tools …');
                    await IkaTools.send(data);
                } else {
                    this.show(data);
                }
            } catch (e) {
                // console.error ist auf der Spielseite teils überschrieben
                try { W.console.log(LOG, e); } catch (x) { /* egal */ }
                alert('Export fehlgeschlagen: ' + (e && e.message));
            } finally {
                this.busy = false;
                status(label);
            }
        },

        show(data) {
            const text = JSON.stringify(data, null, 2);
            const modal = $(`
<div class="ike-modal-backdrop">
  <div class="ike-modal" style="width: 760px;">
    <h3>Kampfbericht exportieren</h3>
    <div class="ike-modal-body ike-export-body">
      <div class="ike-hint ike-export-info"></div>
      <textarea class="ike-export-text" readonly spellcheck="false"></textarea>
    </div>
    <div class="ike-modal-actions">
      <button class="ike-btn ike-export-file">Als Datei speichern</button>
      <button class="ike-btn ike-cancel">Schließen</button>
      <button class="ike-btn ike-primary ike-export-copy">In Zwischenablage kopieren</button>
    </div>
  </div>
</div>`);
            modal.find('.ike-export-info').text(data.title + ' · ' + data.rounds + ' Runden · ' + fmt2(text.length) + ' Zeichen');
            modal.find('.ike-export-text').val(text);
            const close = () => modal.remove();
            modal.on('click', (e) => { if (e.target === modal[0]) close(); });
            modal.find('.ike-cancel').on('click', close);
            modal.find('.ike-export-copy').on('click', (e) => {
                const btn = $(e.currentTarget);
                copyText(text, modal.find('.ike-export-text')[0]).then(() => {
                    btn.text('Kopiert ✓');
                    setTimeout(() => btn.text('In Zwischenablage kopieren'), 2000);
                });
            });
            modal.find('.ike-export-file').on('click', () => {
                const a = document.createElement('a');
                a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
                a.download = 'kampf-' + data.world + '-' + data.combatId + '.json';
                document.body.appendChild(a);
                a.click();
                setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
            });
            $('body').append(modal);
            // direkt kopieren; klappt das nicht (Klick zu lange her), bleibt der Knopf
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(() => modal.find('.ike-export-copy').text('Kopiert ✓'), () => null);
            }
        },
    };

    // ------------------------------------------------------------------
    // ika-tools: Konto verbinden (Code bestätigen) und Kampfberichte hochladen
    // ------------------------------------------------------------------

    const IkaTools = {
        BASE: 'https://www.ikatools.de',
        KEY: 'ikeIkaTools',          // { token, user, visibility } – nur in diesem Browser
        QUEUE: 'ikeIkaToolsQueue',   // bei Netzwerkfehler zurückgestellte Berichte
        VIS: { alliance: 'Allianz', private: 'Nur ich', link: 'Jeder mit Link' },
        connecting: null,

        get() {
            try { return JSON.parse(localStorage.getItem(this.KEY)) || {}; } catch (e) { return {}; }
        },

        set(v) {
            localStorage.setItem(this.KEY, JSON.stringify(v));
        },

        visibility() {
            const v = this.get().visibility;
            return this.VIS[v] ? v : 'alliance';
        },

        async api(method, url, body, token) {
            const headers = { Accept: 'application/json' };
            if (body) headers['Content-Type'] = 'application/json';
            if (token) headers.Authorization = 'Bearer ' + token;
            const res = await fetch(/^https:/.test(url) ? url : this.BASE + url, {
                method, headers, body: body ? JSON.stringify(body) : undefined, credentials: 'omit',
            });
            let data = null;
            try { data = await res.json(); } catch (e) { /* leer */ }
            return { status: res.status, data, retryAfter: parseInt(res.headers.get('Retry-After'), 10) || 0 };
        },

        sleep(ms) {
            return new Promise((r) => setTimeout(r, ms));
        },

        // Geräte-Login: Code holen, Bestätigungsseite öffnen, auf den Token warten
        async connect(status) {
            // Tab sofort im Klick öffnen, sonst blockt der Browser das Popup
            const tab = W.open('about:blank', '_blank');
            let r;
            try {
                r = await this.api('POST', '/api/connect');
            } catch (e) {
                if (tab) tab.close();
                throw new Error('ika-tools nicht erreichbar');
            }
            if (r.status !== 201 || !r.data || !r.data.url) {
                if (tab) tab.close();
                throw new Error((r.data && r.data.message) || 'Verbinden fehlgeschlagen (' + r.status + ')');
            }
            if (tab) {
                tab.opener = null;
                tab.location.href = r.data.url;
                status('Bitte im neuen Tab bei ika-tools bestätigen …');
            } else {
                status('Popup blockiert – bitte diese Seite öffnen und bestätigen: ' + r.data.url);
            }
            const end = Date.now() + (r.data.expires_in || 600) * 1000;
            this.connecting = true;
            try {
                while (Date.now() < end && this.connecting) {
                    await this.sleep(2500);
                    let p;
                    try {
                        p = await this.api('GET', r.data.poll);
                    } catch (e) {
                        continue;
                    }
                    if (p.status === 200 && p.data && p.data.token) {
                        this.set({ ...this.get(), token: p.data.token, user: p.data.user || '' });
                        return p.data.user;
                    }
                    if (p.status === 410) throw new Error('Code abgelaufen – bitte erneut verbinden');
                    if (p.status === 429) await this.sleep((p.retryAfter || 5) * 1000);
                }
            } finally {
                this.connecting = null;
            }
            throw new Error('Verbinden abgebrochen oder abgelaufen');
        },

        disconnect() {
            const s = this.get();
            delete s.token;
            delete s.user;
            this.set(s);
        },

        // → { status, data } ; Netzwerkfehler wirft
        async upload(report, visibility) {
            const s = this.get();
            const q = s.token ? '?visibility=' + encodeURIComponent(visibility || this.visibility()) : '';
            const r = await this.api('POST', '/api/reports' + q, report, s.token);
            if (r.status === 401) this.disconnect();
            return r;
        },

        queue() {
            try { return JSON.parse(localStorage.getItem(this.QUEUE)) || []; } catch (e) { return []; }
        },

        enqueue(report, visibility) {
            const q = this.queue().filter((x) => !(x.report.world === report.world && x.report.combatId === report.combatId));
            q.push({ report, visibility });
            localStorage.setItem(this.QUEUE, JSON.stringify(q.slice(-20)));
        },

        // zurückgestellte Berichte erneut senden (beim Laden des Spiels)
        async flush() {
            const q = this.queue();
            if (!q.length) return;
            const rest = [];
            for (let i = 0; i < q.length; i++) {
                try {
                    const r = await this.upload(q[i].report, q[i].visibility);
                    if (r.status === 429 || r.status >= 500) rest.push(q[i]);
                } catch (e) {
                    rest.push(...q.slice(i));
                    break;
                }
                await this.sleep(1500);
            }
            localStorage.setItem(this.QUEUE, JSON.stringify(rest));
        },

        // Upload mit Ergebnisfenster
        async send(report) {
            const visibility = this.visibility();
            if (JSON.stringify(report).length > 1000000) {
                this.result('Bericht ist größer als 1 MB – ika-tools nimmt ihn nicht an.');
                return;
            }
            let r;
            try {
                r = await this.upload(report, visibility);
            } catch (err) {
                this.enqueue(report, visibility);
                this.result('ika-tools ist gerade nicht erreichbar. Der Bericht ist vorgemerkt und wird beim nächsten Laden des Spiels erneut gesendet.');
                return;
            }
            if ((r.status === 200 || r.status === 201) && r.data && r.data.url) {
                this.result(null, r);
            } else if (r.status === 401) {
                this.result('Die Verbindung zu ika-tools ist ungültig oder wurde getrennt. Bitte in den Einstellungen neu verbinden.', null, true);
            } else if (r.status === 422) {
                this.result('ika-tools hat den Bericht abgelehnt: ' + ((r.data && r.data.message) || 'Export ungültig'));
            } else if (r.status === 429) {
                this.result('Zu viele Uploads – bitte in ' + (r.retryAfter || 60) + ' Sekunden erneut versuchen.');
            } else {
                this.result('Fehler ' + r.status + ((r.data && r.data.message) ? ': ' + r.data.message : ''));
            }
        },

        result(error, r, reconnect) {
            $('.ike-modal-backdrop').remove();
            const ok = !error;
            const modal = $(`
<div class="ike-modal-backdrop">
  <div class="ike-modal ike-ikt-result">
    <h3></h3>
    <div class="ike-ikt-body"></div>
    <div class="ike-modal-actions">
      <button class="ike-btn ike-cancel">Schließen</button>
    </div>
  </div>
</div>`);
            const body = modal.find('.ike-ikt-body');
            const actions = modal.find('.ike-modal-actions');
            const close = () => modal.remove();
            modal.on('click', (e) => { if (e.target === modal[0]) close(); });
            modal.find('.ike-cancel').on('click', close);
            if (ok) {
                const url = r.data.url;
                modal.find('h3').text(r.status === 201 ? 'An ika-tools gesendet ✓' : 'Bei ika-tools aktualisiert ✓');
                body.append($('<p>').text(r.status === 201 ? 'Der Bericht ist jetzt bei ika-tools.' : 'Den Bericht gab es schon, die Daten wurden aktualisiert.'));
                body.append($('<div class="ike-ikt-link">').append($('<a target="_blank" rel="noopener">').attr('href', url).text(url)));
                body.append($('<p class="ike-hint">').text('Sichtbar für: ' + (this.VIS[r.data.visibility] || r.data.visibility)));
                if (r.data.visibility === 'alliance') {
                    body.append($('<p class="ike-hint">').html('„Allianz“ greift erst, wenn dein Spieler in ika-tools <a target="_blank" rel="noopener" href="' + this.BASE + '/account#players">verknüpft</a> ist.'));
                }
                const copy = $('<button class="ike-btn">Link kopieren</button>').on('click', () => copyText(url).then(() => copy.text('Kopiert ✓')));
                const open = $('<button class="ike-btn ike-primary">Öffnen</button>').on('click', () => { W.open(url, '_blank', 'noopener'); close(); });
                actions.prepend(copy).append(open);
            } else {
                modal.find('h3').text('ika-tools');
                body.append($('<p>').text(error));
                if (reconnect) {
                    actions.append($('<button class="ike-btn ike-primary">Einstellungen</button>').on('click', () => openSettings('ikatools')));
                }
            }
            $('body').append(modal);
        },

        // Reiter „ika-tools“ in den Einstellungen; Änderungen gelten sofort
        settingsPane(pane) {
            pane.html(`
<div class="ike-ikt-card">
  <div class="ike-ikt-head">
    <span class="ike-ikt-dot"></span>
    <div><b class="ike-ikt-title"></b><small class="ike-ikt-sub"></small></div>
  </div>
  <div class="ike-ikt-actions">
    <button class="ike-btn ike-ikt-connect"></button>
  </div>
  <div class="ike-hint ike-ikt-msg"></div>
</div>
<div class="ike-group-title">Sichtbarkeit hochgeladener Berichte</div>
<select class="ike-input ike-ikt-vis"></select>
<div class="ike-hint">„Allianz“ greift erst, wenn du deinen Spieler auf der <a target="_blank" rel="noopener" href="${this.BASE}/account#players">ika-tools-Kontoseite</a> verknüpft hast.</div>
<div class="ike-group-title">Was wird gesendet?</div>
<div class="ike-hint">Nur Kampfberichte, die du selbst über „Exportieren → An ika-tools senden“ verschickst. Der Zugang wird nur in diesem Browser gespeichert; alle Verbindungen siehst und trennst du unter <a target="_blank" rel="noopener" href="${this.BASE}/account#plugin">ika-tools → Konto</a>.</div>`);
            const vis = pane.find('.ike-ikt-vis');
            Object.entries(this.VIS).forEach(([k, v]) => vis.append($('<option>').val(k).text(v)));
            vis.val(this.visibility()).on('change', () => this.set({ ...this.get(), visibility: vis.val() }));
            const msg = (t) => pane.find('.ike-ikt-msg').text(t || '');
            const render = () => {
                const st = this.get();
                pane.find('.ike-ikt-card').toggleClass('on', !!st.token);
                pane.find('.ike-ikt-title').text(st.token ? 'Verbunden als ' + (st.user || '?') : 'Nicht verbunden');
                pane.find('.ike-ikt-sub').text(st.token ? 'Kampfberichte lassen sich direkt an ika-tools senden.'
                    : 'Verbinde dein ika-tools-Konto, um Kampfberichte mit einem Klick hochzuladen.');
                pane.find('.ike-ikt-connect').toggleClass('ike-primary', !st.token)
                    .text(this.connecting ? 'Abbrechen' : st.token ? 'Trennen' : 'Mit ika-tools verbinden');
            };
            pane.find('.ike-ikt-connect').on('click', async () => {
                if (this.connecting) {
                    this.connecting = false;
                    return;
                }
                if (this.get().token) {
                    this.disconnect();
                    msg('In diesem Browser getrennt.');
                    render();
                    return;
                }
                try {
                    const p = this.connect((t) => { msg(t); render(); });
                    render();
                    const user = await p;
                    msg('');
                    render();
                    pane.find('.ike-ikt-title').text('Verbunden als ' + user + ' ✓');
                } catch (e) {
                    msg(e.message);
                    render();
                }
            });
            render();
        },
    };

    // ------------------------------------------------------------------
    // Start
    // ------------------------------------------------------------------

    function run(name, fn) {
        try {
            fn();
        } catch (e) {
            console.error(LOG, 'Fehler in Modul ' + name, e);
        }
    }

    function start() {
        if (!W.jQuery || !W.ikariam || !document.body) {
            return false;
        }
        $ = W.jQuery;

        Settings.load();
        addStyles();
        Tip.init();
        TradeRoutes.load();
        if (!Settings.enabled('navigation')) {
            // ohne Städteleiste trotzdem an die Einstellungen kommen
            $('<button class="ike-btn ike-gear-fallback" title="Companion-Einstellungen">⚙</button>')
                .css({ position: 'fixed', left: '12px', bottom: '44px', zIndex: 99990 })
                .on('click', openSettings)
                .appendTo('body');
        }

        if (Settings.enabled('navigation')) run('navigation', () => Navigation.init());
        run('mobile', () => Mobile.init());
        if (Settings.enabled('reports')) run('reports', () => Reports.init());
        if (Settings.enabled('reports')) setTimeout(() => IkaTools.flush().catch(() => null), 8000);

        // Insel und Weltkarte werden vom Spiel nachträglich (neu) gerendert:
        // bei jeder DOM-Änderung entprellt erneut anwenden.
        const appliers = [['ownAlly', () => OwnAlly.scan()]];
        if (Settings.enabled('reports')) appliers.push(['combatExport', () => CombatExport.inject()]);
        if (Settings.enabled('intel')) appliers.push(['intel', () => Intel.scan()]);
        if (Settings.enabled('helper')) {
            appliers.push(['ports', () => Ports.scan()]);
            if (Settings.enabled('navigation') && Settings.enabled('navResources')) {
                appliers.push(['buildCost', () => BuildCost.apply()]);
                run('transport', () => Transport.resume());
            }
        }
        if (Settings.enabled('navResources')) {
            appliers.push(['tradeRoutes', () => {
                if (TradeRoutes.scan() && Navigation.nav) {
                    Navigation.render();
                }
            }]);
        }
        if (Settings.enabled('island')) appliers.push(['island', () => Island.apply()]);
        if (Settings.enabled('worldmap')) appliers.push(['worldmap', () => Worldmap.apply()]);

        if (appliers.length) {
            const applyAll = () => appliers.forEach(([name, fn]) => run(name, fn));
            new MutationObserver(debounce(applyAll, 150)).observe(document.body, { childList: true, subtree: true });
            applyAll();
            setInterval(applyAll, 60000); // relative Zeiten ("⚔ 2h") aktuell halten
        }

        // Testlabor (lokal): Zugriff auf Module für Diagnose
        if (location.hostname === '127.0.0.1') W.__ike = { Mobile, Report, Navigation };

        console.log(LOG, 'geladen', Settings.data.modules);
        return true;
    }

    let tries = 0;
    const timer = setInterval(() => {
        if (start() || ++tries > 50) {
            clearInterval(timer);
        }
    }, 200);
})();
