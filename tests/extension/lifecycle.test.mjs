import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createEnvironment} from './gnome-environment.mjs';

const listing = 'US  United States  Miami  10 ms\nDE  Germany  Berlin  —';
async function start(options) {
    const app = await createEnvironment(options);
    app.commands.push({output: 'Disconnected'}, {output: listing});
    return app.start();
}

test('poll timer refreshes status and remains scheduled until shutdown', async () => {
    const app = await start(); const poll = [...app.timers.values()][0];
    app.commands.push({output: 'Connected to Miami'});
    assert.equal(poll.callback(), true); await app.settle(); assert.equal(app.toggle.checked, true);
    app.stop(); const count = app.calls.length; await app.refresh(); assert.equal(app.calls.length, count);
});

test('disconnect success clears indicator after confirmed status', async () => {
    const app = await start(); app.commands.push({output: 'Connected to Miami'}); await app.refresh();
    app.commands.push({output: 'Disconnected'}, {output: 'Disconnected'}); await app.click();
    assert.equal(app.toggle.checked, false); assert.equal(app.indicator.children[0].visible, false);
    assert.equal(app.toggle.reactive, true); assert.equal(app.toggle.subtitle, 'US -> MIAMI');
});

for (const [options, height] of [[{height: 300}, 160], [{height: 500}, 180], [{height: 2000}, 300], [{noMonitor: true}, 300]]) {
    test(`server scroll adapts to monitor ${JSON.stringify(options)}`, async () => {
        const app = await start(options); assert.equal(app.actors.find(actor => actor.policy).height, height);
        await app.press('🇩🇪 Germany'); await app.press('Berlin');
        assert.ok(app.calls.some(call => call.argv.at(-1) === 'Berlin'));
    });
}

test('duplicate listing is suppressed, and cancellation ignores late list results', async () => {
    const app = await start(); app.commands.push({deferred: true, output: listing});
    await app.press('Refresh server list'); const count = app.calls.length;
    await app.press('Refresh server list'); assert.equal(app.calls.length, count);
    app.stop(); app.processes.at(-1).complete(); await app.settle();
    assert.equal(app.warnings.length, 0);
    const previousAction = app.actors.flatMap(actor => actor.actions ?? [])
        .find(action => action.text === 'Refresh server list');
    assert.equal(previousAction.destroyed, true);
    previousAction.callback();
    await app.settle();
    assert.equal(app.calls.length, count);
});

test('country latency lookup excludes toggle, status and duplicate lookup until completion', async () => {
    const app = await start(); app.commands.push({deferred: true, output: listing});
    await app.press('Connect to lowest-ping server in United States');
    const count = app.calls.length; assert.equal(app.toggle.subtitle, 'Checking ping: US…');
    await app.click(); await app.refresh(); await app.press('Connect to lowest-ping server in Germany');
    await app.press('⚡ Connect to fastest server'); assert.equal(app.calls.length, count);
    app.stop(); app.processes.at(-1).complete(); await app.settle();
    assert.equal(app.calls.length, count); assert.equal(app.notifications.length, 0);
});

test('country latency lookup reports CLI errors and permits retry', async () => {
    const app = await start(); app.commands.push({success: false});
    await app.press('Connect to lowest-ping server in United States');
    assert.match(app.notifications[0][1], /Could not refresh server latency/);
    app.commands.push({success: false, output: 'offline'});
    await app.press('Connect to lowest-ping server in United States');
    assert.match(app.notifications[1][1], /offline/);
});

test('listing error without output uses default diagnostic', async () => {
    const app = await start(); app.commands.push({success: false}); await app.press('Refresh server list');
    assert.match(app.warnings[0], /Could not load server list/);
});

test('global fastest waits for a reported city before saving it', async () => {
    const app = await start();
    app.commands.push({output: 'Connection requested'}, {output: 'VPN active, but status unavailable'});
    await app.press('⚡ Connect to fastest server');
    assert.deepEqual(Array.from(app.calls[2].argv.slice(1)), ['connect', '-f']);
    assert.equal(app.saved, undefined); assert.equal(app.toggle.subtitle, 'Connecting…');
});

for (const fastest of [false, true]) test(`switch retry tracks whether disconnection succeeded, fastest=${fastest}`, async () => {
    for (const disconnected of [false, true]) {
        const app = await start({programs: {'adguardvpn-cli': '/cli', kgx: '/kgx'}});
        app.commands.push({output: 'Connected to Miami'}); await app.refresh();
        await app.press('🇺🇸 United States');
        app.commands.push({success: disconnected});
        if (fastest) await app.press('⚡ Connect to fastest server');
        else {
            // Select another city after refreshing the catalog.
            app.commands.unshift({output: 'US  United States  New York  5 ms'});
            await app.press('Refresh server list'); await app.press('🇺🇸 United States');
            await app.press('New York — 5 ms');
        }
        assert.equal(app.calls.filter(call => call.flags === 0).length, disconnected ? 1 : 0);
        if (disconnected) await app.finishTerminalAction(false);
        await app.press('Retry in Terminal');
        const terminal = app.calls.at(-1);
        assert.equal(terminal.flags, 0);
        assert.equal(terminal.argv.at(-2), fastest
            ? (disconnected ? 'fastest' : 'switch-fastest') : (disconnected ? 'connect' : 'switch'));
        if (!fastest) assert.equal(terminal.argv.at(-1), 'New York');
        app.stop();
    }
});

test('retry with no terminal reports why the command cannot be opened', async () => {
    const app = await start(); app.commands.push({output: 'Connected to Miami'}); await app.refresh();
    app.commands.push({success: false}); await app.click();
    assert.match(app.notifications[0][1], /Command failed/);
    const count = app.calls.length;
    await app.press('Retry in Terminal');
    assert.match(app.notifications.at(-1)[1], /No supported terminal found/);
    assert.equal(app.calls.length, count);
    app.stop();
});

test('late action failure after shutdown neither notifies nor changes UI', async () => {
    const app = await start(); app.commands.push({deferred: true, success: false});
    await app.click(); app.stop(); app.processes.at(-1).complete(); await app.settle();
    assert.equal(app.notifications.length, 0); assert.equal(app.toggle.reactive, false);
});

const refreshList = 'Refresh server list';
const fastestInUS = 'Connect to lowest-ping server in United States';
const updatedListing = 'US  United States  Miami  30 ms\nUS  United States  New York  7 ms';

for (const [first, second] of [[refreshList, fastestInUS], [fastestInUS, refreshList]]) {
    test(`overlapping server requests share one CLI call when ${first} starts first`, async () => {
        const app = await start();
        const count = app.calls.length;
        app.commands.push({deferred: true, output: updatedListing});
        await app.press(first);
        const listingProcess = app.processes.at(-1);
        await app.press(second);
        assert.deepEqual(app.calls.slice(count).map(call => call.argv[1]), ['list-locations']);
        app.commands.push({output: 'OK'}, {output: 'Connected to New York'});
        listingProcess.complete();
        await app.settle();
        assert.deepEqual(app.calls.slice(count).map(call => Array.from(call.argv.slice(1))), [
            ['list-locations'], ['connect', '-l', 'New York'], ['status'],
        ]);
        await app.press('🇺🇸 United States');
        assert.ok(app.actors.some(actor => actor.text === 'New York — 7 ms'));
        app.stop();
    });
}

test('country lookup without a ping still publishes the refreshed server list', async () => {
    const app = await start();
    app.commands.push({output: 'US  United States  Miami  —\nCA  Canada  Toronto  7 ms'});
    await app.press(fastestInUS);
    assert.match(app.notifications[0][1], /No ping data available for US/);
    assert.ok(app.calls.every(call => call.argv[1] !== 'connect'));
    await app.press('🇨🇦 Canada');
    app.stop();
});

test('a failed shared listing retains the servers and lets the search retry', async () => {
    const app = await start();
    app.commands.push({deferred: true, success: false, output: 'Network offline'});
    await app.press(refreshList);
    const listingProcess = app.processes.at(-1);
    await app.press(fastestInUS);
    listingProcess.complete();
    await app.settle();
    assert.match(app.notifications.at(-1)[1], /Network offline/);
    assert.match(app.warnings.at(-1), /Network offline/);
    await app.press('🇺🇸 United States');
    await app.press('← Back to countries');
    app.commands.push({output: updatedListing}, {output: 'OK'}, {output: 'Connected to New York'});
    await app.press(fastestInUS);
    assert.deepEqual(app.calls.slice(-3).map(call => Array.from(call.argv.slice(1))), [
        ['list-locations'], ['connect', '-l', 'New York'], ['status'],
    ]);
    app.stop();
});

test('shutdown cancels a shared listing without publishing it or connecting', async () => {
    const app = await start();
    app.commands.push({deferred: true, output: updatedListing});
    await app.press(fastestInUS);
    const listingProcess = app.processes.at(-1);
    await app.press(refreshList);
    const count = app.calls.length;
    app.stop();
    assert.equal(listingProcess.forced, true);
    listingProcess.complete();
    await app.settle();
    assert.equal(app.calls.length, count);
    assert.equal(app.notifications.length, 0);
    assert.equal(app.warnings.length, 0);
});

test('country lookup refreshes status when the fastest server is already connected', async () => {
    const app = await start();
    app.commands.push({output: 'Connected to Miami'});
    await app.refresh();
    const count = app.calls.length;
    app.commands.push({output: listing}, {output: 'Connected to Miami'});
    await app.press(fastestInUS);
    assert.deepEqual(app.calls.slice(count).map(call => call.argv[1]), ['list-locations', 'status']);
    assert.equal(app.toggle.subtitle, 'US -> MIAMI');
    app.stop();
});

test('timed-out shared listing can be retried after both callers finish', async () => {
    const app = await start();
    app.commands.push({deferred: true});
    await app.press(fastestInUS);
    const listingProcess = app.processes.at(-1);
    await app.press(refreshList);
    const [timeoutId, timeout] = [...app.timers.entries()].find(([, timer]) => timer.seconds === 25);
    app.timers.delete(timeoutId);
    timeout.callback();
    assert.equal(listingProcess.forced, true);
    listingProcess.complete();
    await app.settle();
    assert.match(app.notifications.at(-1)[1], /Timeout/);
    const count = app.calls.length;
    app.commands.push({output: updatedListing});
    await app.press(refreshList);
    assert.deepEqual(app.calls.slice(count).map(call => call.argv[1]), ['list-locations']);
    await app.press('🇺🇸 United States');
    assert.ok(app.actors.some(actor => actor.text === 'New York — 7 ms'));
    app.stop();
});
