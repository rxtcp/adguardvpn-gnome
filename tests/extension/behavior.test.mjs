import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createEnvironment, plain} from './gnome-environment.mjs';

const listing = 'US  United States  Miami  25 ms\nUS  United States  New York  10 ms\nDE  Germany  Berlin  —';
async function start(options) {
    const environment = await createEnvironment(options);
    environment.commands.push({output: 'Disconnected'}, {output: listing});
    return environment.start();
}

test('initial state, polling interval and complete shutdown', async () => {
    const app = await start();
    assert.equal(app.toggle.checked, false);
    assert.equal(app.indicator.children[0].visible, false);
    assert.equal([...app.timers.values()][0].seconds, 8);
    assert.deepEqual(plain(app.calls.map(call => call.argv.slice(1))), [['status'], ['list-locations']]);
    app.stop();
    assert.equal(app.timers.size, 0);
    assert.equal(app.cancelled, true);
    assert.equal(app.toggle.destroyed, true);
    assert.equal(app.indicator.destroyed, true);
});

test('server menu exposes the connection and refresh actions', async () => {
    const app = await start();
    const labels = app.actors.flatMap(actor => (actor.actions ?? []).filter(action => action.visible).map(action => action.text));
    assert.deepEqual(labels, ['⚡ Connect to fastest server', 'Refresh server list', 'Add Site Exclusion…']);
    app.stop();
});

for (const shellVersion of [45, 51]) {
    test(`GNOME Shell ${shellVersion} shows the menu header and server list vertically`, async () => {
        const app = await start({shellVersion});
        const title = app.actors.find(actor => actor.text === 'AdGuard VPN');
        const scroll = app.toggle.menu.box.children.find(actor => actor.policy);
        assert.equal(title.parent.isVertical, true);
        assert.equal(scroll.children[0].isVertical, true);
        assert.equal(scroll.children[0].children.length, 2);
        app.stop();
    });
}

for (const [saved, location] of [[undefined, 'US'], ['Miami', 'Miami'], ['{"location":"Berlin","iso":"DE"}', 'Berlin'], ['{bad', 'US']]) {
    test(`toggle connects to saved/default location: ${saved}`, async () => {
        const app = await start({saved});
        await app.click();
        assert.deepEqual(plain(app.calls[2].argv.slice(1)), ['connect', '-l', location]);
        // Selecting the already preferred location does not rewrite preferences.
        if (location === 'US') assert.equal(app.saved, saved);
        else assert.equal(JSON.parse(app.saved).location, location);
    });
}

test('confirmed external status updates indicator, formatted subtitle and saved preference', async () => {
    const app = await start();
    app.commands.push({output: '\x1b[32mConnected to Miami in TUN mode\x1b[0m', success: false});
    await app.refresh();
    assert.equal(app.toggle.checked, true);
    assert.equal(app.toggle.subtitle, 'US -> MIAMI');
    assert.equal(app.indicator.children[0].visible, true);
    assert.deepEqual(JSON.parse(app.saved), {location: 'Miami', iso: 'US'});
});

test('JSON preferences with surrounding location whitespace normalize during menu initialization', async () => {
    const app = await start({saved: '{"location":" Miami ","iso":"US"}'});
    assert.deepEqual(JSON.parse(app.saved), {location: 'Miami', iso: 'US'});
    assert.ok(app.actors.some(actor => actor.text === 'Default: US -> MIAMI'));
    assert.equal(app.toggle.subtitle, 'US -> MIAMI');
});

test('unknown status grace retains confirmed indicator and then reports unavailable', async () => {
    const app = await start();
    app.commands.push({output: 'Connected to Miami'}); await app.refresh();
    app.commands.push({output: 'VPN active, but status unavailable'}); await app.refresh();
    assert.equal(app.toggle.subtitle, 'Checking VPN…');
    assert.equal(app.toggle.checked, true);
    app.advance(12);
    app.commands.push({output: '???'}); await app.refresh();
    assert.equal(app.toggle.subtitle, 'Status unavailable');
    assert.equal(app.indicator.children[0].visible, true);
});

test('connection waits for status confirmation and suppresses repeated startup clicks', async () => {
    const app = await start();
    app.commands.push({output: 'Connection requested'}, {output: 'Disconnected'});
    await app.click();
    assert.equal(app.saved, undefined);
    assert.equal(app.toggle.subtitle, 'Connecting…');
    const count = app.calls.length; await app.click(); assert.equal(app.calls.length, count);
    app.commands.push({output: 'Connected to Miami in TUN mode'}); await app.refresh();
    assert.deepEqual(JSON.parse(app.saved), {location: 'Miami', iso: 'US'});
});

test('VPN controls use the user CLI even if a previous helper is installed', async () => {
    const app = await start({files: ['/usr/local/bin/adguardvpn-gnome-ctl']});
    app.commands.push({output: 'OK'}, {output: 'Connected to Miami'});
    await app.click();
    app.commands.push({output: 'OK'}, {output: 'Disconnected'});
    await app.click();
    assert.deepEqual(plain(app.calls.map(call => call.argv)), [
        ['status'], ['list-locations'], ['connect', '-l', 'US'], ['status'], ['disconnect'], ['status'],
    ].map(args => ['/bin/adguardvpn-cli', ...args]));
    app.stop();
});

test('startup grace expires exactly at thirty seconds', async () => {
    const app = await start(); await app.click();
    app.advance(30); await app.refresh();
    assert.equal(app.toggle.subtitle, 'US');
    const count = app.calls.length; await app.click(); assert.ok(app.calls.length > count);
});

test('country navigation sorts cities, keeps back outside scroll, and reconnects in order', async () => {
    const app = await start();
    await app.press('🇺🇸 United States');
    const scroll = app.actors.find(actor => actor.policy);
    assert.equal(scroll.children[0].children[0].child.children[0].text, 'New York — 10 ms');
    assert.equal(scroll.scroll, 0);
    assert.ok(app.toggle.menu.box.children.some(child => child.visible && child.child?.children?.[0]?.text === '← Back to countries'));
    app.commands.push({output: 'Connected to Miami'}); await app.refresh();
    app.commands.push({output: 'Disconnected'}, {output: 'OK'}, {output: 'Connected to New York'});
    await app.press('New York — 10 ms');
    assert.deepEqual(plain(app.calls.slice(-3).map(call => call.argv.slice(1))), [['disconnect'], ['connect', '-l', 'New York'], ['status']]);
    await app.press('← Back to countries');
    app.toggle.menu.emit('open-state-changed', true);
    assert.equal(scroll.scroll, 0);
});

test('selecting current city remembers it without restarting the connection', async () => {
    const app = await start(); app.commands.push({output: 'Connected to Miami'}); await app.refresh();
    await app.press('🇺🇸 United States'); const count = app.calls.length;
    await app.press('Miami — 25 ms'); assert.equal(app.calls.length, count);
});

test('global fastest uses CLI flag and saves the reported successful city', async () => {
    const app = await start();
    app.commands.push({output: 'Successfully Connected to Miami'}, {output: 'Connected to Miami'});
    await app.press('⚡ Connect to fastest server');
    assert.deepEqual(plain(app.calls[2].argv.slice(1)), ['connect', '-f']);
    assert.equal(JSON.parse(app.saved).location, 'Miami');
});

test('country fastest refreshes latency and selects measured minimum', async () => {
    const app = await start();
    app.commands.push({output: listing}, {output: 'OK'}, {output: 'Connected to New York'});
    await app.press('Connect to lowest-ping server in United States');
    assert.deepEqual(plain(app.calls.slice(-3).map(call => call.argv.slice(1))), [['list-locations'], ['connect', '-l', 'New York'], ['status']]);
});

test('country fastest without measurements notifies without connecting', async () => {
    const app = await start(); app.commands.push({output: listing});
    await app.press('Connect to lowest-ping server in Germany');
    assert.match(app.notifications[0][1], /No ping data available for DE/);
    assert.equal(app.calls.filter(call => call.argv.includes('connect')).length, 0);
});

const terminalRetryLabel = 'Retry in Terminal';
const retryMenuAction = app => app.actors.flatMap(actor => actor.actions ?? [])
    .find(action => action.text === terminalRetryLabel);

test('enabling VPN opens Ptyxis once and waits for the CLI before checking status', async () => {
    const app = await start({programs: {'adguardvpn-cli': '/cli', ptyxis: '/bin/ptyxis'}});
    await app.click();
    const command = app.calls.at(-1);
    assert.deepEqual(plain(command.argv.slice(-3)), ['/cli', 'connect', 'US']);
    assert.equal(command.argv[0], '/bin/ptyxis');
    assert.deepEqual(plain(command.argv.slice(1, 4)), ['--standalone', '--title=AdGuard VPN', '--']);
    assert.equal(command.flags, 0);
    assert.equal(app.toggle.reactive, false);
    assert.equal(app.toggle.checked, false);
    assert.equal(app.startTerminalAction(), true);
    const count = app.calls.length;
    await app.click();
    await app.refresh();
    await app.press('⚡ Connect to fastest server');
    assert.equal(app.calls.length, count);

    app.commands.push({output: 'Connected to Miami in TUN mode'});
    await app.finishTerminalAction();
    assert.equal(app.calls.at(-1).argv[1], 'status');
    assert.equal(app.toggle.reactive, true);
    assert.equal(app.toggle.checked, true);
    assert.equal(app.toggle.subtitle, 'US -> MIAMI');
    app.stop();
});

test('global fastest opens the terminal and saves the city confirmed by status', async () => {
    const app = await start({programs: {'adguardvpn-cli': '/cli', ptyxis: '/ptyxis'}});
    await app.press('⚡ Connect to fastest server');
    assert.deepEqual(plain(app.calls.at(-1).argv.slice(-3)), ['/cli', 'fastest', '']);
    app.commands.push({output: 'Connected to Miami'});
    await app.finishTerminalAction();
    assert.equal(JSON.parse(app.saved).location, 'Miami');
    app.stop();
});

test('a cancelled terminal connection leaves the VPN off and allows retry', async () => {
    const app = await start({saved: 'Miami', programs: {'adguardvpn-cli': '/cli', ptyxis: '/ptyxis'}});
    const saved = app.saved;
    await app.click();
    assert.equal(app.calls.at(-1).argv[0], '/ptyxis');
    await app.finishTerminalAction(false);
    assert.equal(app.toggle.checked, false);
    assert.equal(app.toggle.reactive, true);
    assert.equal(app.toggle.subtitle, 'US -> MIAMI');
    assert.equal(app.saved, saved);
    assert.equal(retryMenuAction(app).visible, true);
    assert.match(app.notifications.at(-1)[1], /failed or was cancelled/);
    app.stop();
});

test('late terminal success after disable does not update the saved location', async () => {
    const app = await start({saved: 'Miami', programs: {'adguardvpn-cli': '/cli', ptyxis: '/ptyxis'}});
    const saved = app.saved;
    await app.press('🇺🇸 United States');
    await app.press('New York — 10 ms');
    assert.equal(app.calls.at(-1).argv[0], '/ptyxis');
    app.stop();
    await app.finishTerminalAction();
    assert.equal(app.saved, saved);
    assert.equal(app.notifications.length, 0);
    assert.equal(app.timers.size, 0);
});

test('a failed background connection can be retried when a terminal becomes available', async () => {
    const programs = {'adguardvpn-cli': '/bin/adguardvpn-cli'};
    const app = await start({programs});
    const terminals = () => app.calls.filter(call => call.flags === 0);
    assert.equal(retryMenuAction(app)?.visible ?? false, false);
    app.commands.push({success: false, output: 'Network offline'});
    await app.click();
    assert.equal(terminals().length, 0);
    assert.match(app.notifications[0][1], /Network offline/);
    assert.equal(retryMenuAction(app).visible, true);
    programs.ptyxis = '/bin/ptyxis';
    await app.press(terminalRetryLabel);
    retryMenuAction(app).callback();
    assert.equal(retryMenuAction(app).visible, false);
    assert.equal(app.toggle.checked, false);
    assert.deepEqual(plain(terminals().map(call => [call.argv[0], call.argv.at(-2), call.argv.at(-1)])), [
        ['/bin/ptyxis', 'connect', 'US'],
    ]);

    app.commands.push({output: 'Connected to Miami'});
    await app.finishTerminalAction();
    assert.equal(app.toggle.checked, true);
    assert.equal(app.toggle.subtitle, 'US -> MIAMI');
    app.commands.push({success: false, output: 'Access denied'});
    await app.click();
    assert.equal(terminals().length, 1);
    assert.match(app.notifications[1][1], /Access denied/);
    await app.press(terminalRetryLabel);
    assert.equal(terminals().length, 2);
    assert.equal(terminals()[1].argv.at(-2), 'disconnect');
    app.stop();
});

test('standalone global fastest retries the CLI fastest command', async () => {
    const app = await start({programs: {'adguardvpn-cli': '/cli', ptyxis: '/ptyxis'}});
    await app.press('⚡ Connect to fastest server');
    await app.finishTerminalAction(false);
    await app.press(terminalRetryLabel);
    assert.deepEqual(plain(app.calls.at(-1).argv.slice(-3)), ['/cli', 'fastest', '']);
    app.stop();
});

test('a terminal that fails to start leaves the retry action available', async () => {
    const app = await start({programs: {'adguardvpn-cli': '/cli', ptyxis: '/ptyxis'}});
    app.commands.push({spawnError: 'Ptyxis could not start'});
    await app.click();
    const count = app.calls.length;
    app.commands.push({spawnError: 'Ptyxis could not start'});
    await app.press(terminalRetryLabel);
    assert.match(app.notifications.at(-1)[1], /Could not open a terminal.*Ptyxis could not start/);
    assert.equal(retryMenuAction(app).visible, true);
    assert.equal(app.calls.length, count + 1);
    await app.press(terminalRetryLabel);
    assert.equal(retryMenuAction(app).visible, false);
    app.stop();
});

test('a new operation and shutdown remove the previous terminal retry', async () => {
    const app = await start({programs: {'adguardvpn-cli': '/cli', ptyxis: '/ptyxis'}});
    await app.click();
    await app.finishTerminalAction(false);
    const item = retryMenuAction(app);
    assert.equal(item.visible, true);
    await app.press('⚡ Connect to fastest server');
    assert.equal(item.visible, false);
    const count = app.calls.length;
    item.callback();
    assert.equal(app.calls.length, count);
    await app.finishTerminalAction(false);
    assert.equal(item.visible, true);
    const completed = app.calls.length;
    app.stop();
    assert.equal(item.visible, false);
    item.callback();
    assert.equal(app.calls.length, completed);
});

test('a failed disconnect during switching never starts another connection', async () => {
    const app = await start(); app.commands.push({output: 'Connected to Miami'}); await app.refresh();
    await app.press('🇺🇸 United States');
    app.commands.push({success: false}); await app.press('New York — 10 ms');
    assert.equal(app.calls.filter(call => call.argv.includes('connect')).length, 0);
    assert.match(app.notifications[0][1], /Could not disconnect from the previous server/);
});

test('FASTEST status confirms connection without saving a fabricated location', async () => {
    const app = await start(); app.commands.push({output: 'Connected to FASTEST in TUN mode'}); await app.refresh();
    assert.equal(app.toggle.subtitle, 'FASTEST'); assert.equal(app.toggle.checked, true);
    assert.equal(app.saved, undefined);
});

test('missing CLI shows a useful state and click notification', async () => {
    const app = await start({programs: {}});
    assert.equal(app.toggle.subtitle, 'AdGuard VPN CLI not found');
    await app.click(); assert.match(app.notifications[0][1], /CLI not found/);
    assert.equal(app.calls.length, 0);
});

test('disable cancels in-flight work and ignores late completion', async () => {
    const app = await start(); app.commands.push({deferred: true, output: 'Connected to Miami'});
    const refresh = app.refresh(), process = app.processes.at(-1), subtitle = app.toggle.subtitle;
    app.stop(); assert.equal(process.forced, true); process.complete(); await refresh;
    assert.equal(app.toggle.subtitle, subtitle); assert.equal(app.saved, undefined);
    assert.equal(app.cancelHandlerCount, 0);
});

test('status and connection duplicates are suppressed; stale status cannot overwrite an action', async () => {
    const app = await start(); app.commands.push({deferred: true, output: 'Connected to Berlin'});
    const refresh = app.refresh(), status = app.processes.at(-1), count = app.calls.length;
    await app.refresh(); assert.equal(app.calls.length, count);
    app.commands.push({deferred: true}); await app.click();
    const connection = app.processes.at(-1); await app.click();
    assert.equal(app.calls.length, count + 1);
    status.complete(); await refresh; assert.equal(app.toggle.subtitle, 'Connecting…');
    app.stop(); connection.complete(); await app.settle();
});

test('listing failure retains previous servers and allows retry', async () => {
    const app = await start(); app.commands.push({success: false, output: 'offline'});
    await app.press('Refresh server list'); assert.match(app.warnings[0], /offline/);
    await app.press('🇺🇸 United States'); await app.press('← Back to countries');
    app.commands.push({output: 'FR  France  Paris  5 ms'}); await app.press('Refresh server list');
    await app.press('🇫🇷 France');
});

test('status exception is shown unless a connection is still starting', async () => {
    const app = await start(); app.commands.push({spawnError: 'unavailable'}); await app.refresh();
    assert.equal(app.toggle.subtitle, 'Status check failed: unavailable');
    await app.click(); app.commands.push({spawnError: 'unavailable'}); await app.refresh();
    assert.equal(app.toggle.subtitle, 'Connecting…');
});

test('late status after switching servers cannot restore the old location', async () => {
    const app = await start();
    app.commands.push({output: 'Connected to Miami'});
    await app.refresh();
    app.commands.push({deferred: true, output: 'Connected to Miami'});
    const pending = app.refresh(), oldStatus = app.processes.at(-1);
    await app.press('🇺🇸 United States');
    app.commands.push({output: 'Disconnected'}, {output: 'OK'}, {deferred: true, output: 'Connected to New York'});
    await app.press('New York — 10 ms');
    const count = app.calls.length;
    await app.refresh();
    assert.equal(app.calls.length, count);

    oldStatus.complete();
    await pending;
    assert.deepEqual(JSON.parse(app.saved), {location: 'New York', iso: 'US'});
    assert.equal(app.toggle.subtitle, 'Connecting…');
    assert.equal(app.calls.length, count + 1);
    assert.equal(app.calls.at(-1).argv[1], 'status');
    app.processes.at(-1).complete();
    await app.settle();
    assert.equal(app.toggle.subtitle, 'US -> NEW YORK');
    assert.equal(app.indicator.children[0].visible, true);
    app.stop();
});

test('late connected status after disconnect cannot restore the connection', async () => {
    const app = await start();
    app.commands.push({output: 'Connected to Miami'});
    await app.refresh();
    app.commands.push({deferred: true, output: 'Connected to Berlin'});
    const pending = app.refresh(), oldStatus = app.processes.at(-1);
    app.commands.push({output: 'OK'}, {output: 'Disconnected'});
    await app.click();
    oldStatus.complete();
    await pending;
    assert.equal(app.toggle.checked, false);
    assert.equal(app.indicator.children[0].visible, false);
    assert.deepEqual(JSON.parse(app.saved), {location: 'Miami', iso: 'US'});
    app.stop();
});

test('late status error during connect does not replace the action caption', async () => {
    const app = await start();
    app.commands.push({deferred: true, finishError: 'Old status failed'});
    const pending = app.refresh(), oldStatus = app.processes.at(-1);
    app.commands.push({deferred: true, output: 'OK'}, {output: 'Connected to Miami'});
    await app.click();
    const connect = app.processes.at(-1), count = app.calls.length;
    oldStatus.complete();
    await pending;
    assert.equal(app.toggle.subtitle, 'Connecting…');
    assert.equal(app.calls.length, count);
    connect.complete();
    await app.settle();
    assert.equal(app.toggle.subtitle, 'US -> MIAMI');
    assert.equal(app.calls.length, count + 1);
    app.stop();
});

test('city and fastest selections wait for the previous connection startup', async () => {
    const app = await start();
    app.commands.push({output: 'OK'}, {output: 'VPN active, but status unavailable'});
    await app.click();
    assert.equal(app.toggle.subtitle, 'Connecting…');
    const count = app.calls.length;
    await app.press('⚡ Connect to fastest server');
    await app.press('Connect to lowest-ping server in United States');
    await app.press('🇺🇸 United States');
    await app.press('New York — 10 ms');
    assert.equal(app.calls.length, count);
    app.commands.push({output: 'Connected to Miami'});
    await app.refresh();
    app.commands.push({output: 'Disconnected'}, {output: 'OK'}, {output: 'Connected to New York'});
    await app.press('New York — 10 ms');
    assert.deepEqual(plain(app.calls.slice(-3).map(call => call.argv.slice(1))), [['disconnect'], ['connect', '-l', 'New York'], ['status']]);
    app.stop();
});

test('terminal startup failure restores the retry action and refreshes status', async () => {
    const app = await start({programs: {'adguardvpn-cli': '/cli', ptyxis: '/ptyxis'}});
    await app.click();
    await app.finishTerminalAction(false);
    app.commands.push({waitError: 'Terminal rejected the command'});
    await app.press(terminalRetryLabel);
    assert.match(app.notifications.at(-1)[1], /Could not open a terminal: Terminal rejected the command/);
    assert.equal(retryMenuAction(app).visible, true);
    assert.equal(app.toggle.reactive, true);
    assert.equal(app.calls.at(-1).argv[1], 'status');
    app.stop();
});

test('an open connection terminal keeps serializing actions after re-enabling the extension', async () => {
    const app = await start({programs: {'adguardvpn-cli': '/cli', ptyxis: '/ptyxis'}});
    await app.click();
    assert.equal(app.startTerminalAction(), true);
    app.stop();
    app.commands.push({output: listing});
    await app.start();
    const count = app.calls.length;
    await app.click();
    await app.press('⚡ Connect to fastest server');
    assert.equal(app.calls.length, count);
    await app.finishTerminalAction();
    app.commands.push({output: 'Connected to Miami'});
    await app.refresh();
    assert.equal(app.toggle.subtitle, 'US -> MIAMI');
    app.stop();
});

test('a terminal startup expiry after shutdown does not report to the removed UI', async () => {
    const app = await start({programs: {'adguardvpn-cli': '/cli', ptyxis: '/ptyxis'}});
    await app.click();
    const count = app.notifications.length;
    app.stop();
    app.advance(11);
    await app.checkTerminalAction();
    assert.equal(app.notifications.length, count);
    assert.equal(app.terminalDirectories.size, 0);
});
