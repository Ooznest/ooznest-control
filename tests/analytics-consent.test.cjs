const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup() {
    const data = new Map(), sessions = new Map(), requests = [], elements = new Map();
    const element = () => ({ disabled: false, textContent: '', addEventListener() {}, focus() {} });
    const storage = map => ({ getItem: key => map.get(key) || null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) });
    let serial = 0;
    const context = vm.createContext({ console, AbortController, Date, JSON, Map, Set,
        localStorage: storage(data), sessionStorage: storage(sessions),
        crypto: { randomUUID: () => `uuid-${++serial}` }, navigator: { userAgent: 'Windows', maxTouchPoints: 0 },
        location: { hostname: 'control.ooznest.co.uk', origin: 'https://control.ooznest.co.uk', pathname: '/', protocol: 'https:' },
        window: { addEventListener() {} },
        document: { title: 'Ooznest Control v1.0.218', addEventListener() {},
            getElementById(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); } },
        registerModal: () => ({ root: element(), show() {}, hide() {} }),
        fetch: async (url, options) => { requests.push({ url, options, body: JSON.parse(options.body) }); }
    });
    const load = file => vm.runInContext(fs.readFileSync(file, 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, ''), context);
    load('js/features/analytics-transport.js');
    return { context, data, sessions, requests, load, allow() { data.set('ooznest.analytics-consent', JSON.stringify({ allowed: true, version: 8, installationId: 'existing-install' })); } };
}

test('no analytics before consent, after decline, stale consent or blocked storage', () => {
    const h = setup();
    for (const value of [null, { allowed: false, version: 8 }, { allowed: true, version: 7, installationId: 'old' }]) {
        if (value) h.data.set('ooznest.analytics-consent', JSON.stringify(value));
        vm.runInContext("createAnalyticsTransport('app').capture('app opened')", h.context);
    }
    h.context.localStorage.getItem = () => { throw Error('blocked'); };
    vm.runInContext("createAnalyticsTransport('app').capture('app opened')", h.context);
    assert.equal(h.requests.length, 0);
});

test('same-origin download and app events retain identity and session, without losing tool surface', () => {
    const h = setup(); h.allow();
    vm.runInContext("createAnalyticsTransport('downloads').capture('download selected'); createAnalyticsTransport('app').capture('tool action selected', {surface:'spoilboard'})", h.context);
    const [a, b] = h.requests.map(x => x.body.properties);
    assert.equal(a.distinct_id, 'existing-install');
    assert.equal(a.$session_id, b.$session_id);
    assert.equal(a.analytics_surface, 'downloads');
    assert.equal(b.surface, 'spoilboard');
    assert.equal(b.environment, 'production');
    assert.equal(h.requests[0].options.keepalive, true);
});

test('cancel aborts pending requests and fails closed until explicitly resumed', () => {
    const h = setup(); h.allow();
    vm.runInContext("const client=createAnalyticsTransport('app');client.capture('app opened');client.cancel();client.capture('job started')", h.context);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].options.signal.aborted, true);
    vm.runInContext("client.resume();client.capture('app opened')", h.context);
    assert.equal(h.requests.length, 2);
});

test('sessions expire after inactivity and consent changes never reuse the old session', () => {
    const h = setup(); h.allow();
    vm.runInContext("const c=createAnalyticsTransport('app');c.capture('app opened')", h.context);
    const original = h.requests[0].body.properties.$session_id;
    const session = JSON.parse(h.sessions.get('ooznest.analytics-session'));
    session.lastSeen -= 31 * 60 * 1000;
    h.sessions.set('ooznest.analytics-session', JSON.stringify(session));
    vm.runInContext("c.capture('app opened')", h.context);
    assert.notEqual(h.requests[1].body.properties.$session_id, original);
    h.data.set('ooznest.analytics-consent', JSON.stringify({ allowed: true, version: 8, installationId: 'new-install' }));
    vm.runInContext("c.capture('app opened')", h.context);
    assert.notEqual(h.requests[2].body.properties.$session_id, h.requests[1].body.properties.$session_id);
});

test('app milestones deduplicate by consenting installation; job IDs correlate outcomes', () => {
    const h = setup(); h.allow(); h.load('js/features/analytics.js');
    vm.runInContext("window.appAnalytics('job started',{source:'stream'});window.appAnalytics('job completed',{source:'stream'})", h.context);
    const bodies = h.requests.map(x => x.body);
    assert.equal(bodies.filter(x => x.event === 'app first observed').length, 1);
    assert.equal(bodies.filter(x => x.event === 'app active day').length, 1);
    assert.equal(bodies.find(x => x.event === 'job started').properties.job_id, bodies.find(x => x.event === 'job completed').properties.job_id);
    vm.runInContext("saveConsent(false);window.appAnalytics('job started',{source:'stream'})", h.context);
    assert.equal(h.requests.length, bodies.length);
});

test('reconfirming consent keeps the installation ID; withdrawing then allowing starts fresh', () => {
    const h = setup(); h.allow(); h.load('js/features/analytics.js');
    vm.runInContext('saveConsent(true)', h.context);
    assert.equal(JSON.parse(h.data.get('ooznest.analytics-consent')).installationId, 'existing-install');
    vm.runInContext('saveConsent(false);saveConsent(true)', h.context);
    assert.notEqual(JSON.parse(h.data.get('ooznest.analytics-consent')).installationId, 'existing-install');
});
