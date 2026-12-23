import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createEnvironment} from './gnome-environment.mjs';

const sectionLabel = 'Exclusions';
const selectArgs = ['site-exclusions', 'mode'];
const addArgs = ['site-exclusions', 'add', '--for-mode', 'general', 'example.com'];
const showArgs = ['site-exclusions', 'show', '--for-mode', 'general'];
const generalList = (...entries) => ['Exclusions for GENERAL mode:', ...entries].join('\n');
const exclusionCalls = app => app.calls.filter(call => call.argv[1] === 'site-exclusions')
    .map(call => Array.from(call.argv.slice(1)));
const descendants = actor => [actor, ...actor.children.flatMap(descendants)];
const visible = actor => actor.visible && (!actor.parent || visible(actor.parent));
const item = app => app.toggle.menu.box.children.find(actor => actor.label?.text === sectionLabel);
const actorsIn = app => descendants(item(app).menu.box);
const entry = app => actorsIn(app).find(actor => actor.hint_text === 'example.com');
const add = app => actorsIn(app).find(actor => actor.accessible_name === 'Add site exclusion');
const contains = (app, text) => actorsIn(app).some(actor => actor.visible && actor.text?.includes(text));

async function start(options) {
    const app = await createEnvironment(options);
    app.commands.push({output: 'Disconnected'}, {output: 'US  United States  Miami  10 ms'});
    return app.start();
}

async function expand(app, list = {output: generalList()}, mode = {output: 'Current exclusion mode is GENERAL'}) {
    app.toggle.menu.open();
    app.commands.push(list, mode);
    await app.press(sectionLabel);
}

test('Exclusions expands in place and shows every saved entry, then displays the confirmed list after Enter', async () => {
    const app = await start();
    assert.ok(item(app), 'Exclusions expander is present in the VPN menu');
    const servers = app.actors.find(actor => actor.label?.text === 'Available servers');
    assert.ok(visible(servers));
    assert.equal(item(app).menu.isOpen, false);
    assert.deepEqual(exclusionCalls(app), []);
    await expand(app, {output: generalList('old.example', '*.external.example', '[2001:db8::2]:443')});
    assert.equal(item(app).menu.isOpen, true);
    assert.equal(visible(servers), false);
    assert.equal(entry(app).label_actor.text, 'Domain');
    assert.equal(add(app).can_focus, true);
    assert.ok(contains(app, '*.external.example'));
    assert.ok(contains(app, '[2001:db8::2]:443'));
    entry(app).set_text(' Example.COM. ');
    app.commands.push({}, {output: generalList('old.example', 'example.com', 'other.example')});
    entry(app).clutter_text.emit('activate');
    await app.settle();
    assert.deepEqual(exclusionCalls(app), [showArgs, selectArgs, addArgs, showArgs]);
    assert.ok(contains(app, 'old.example'));
    assert.ok(contains(app, 'example.com'));
    assert.ok(contains(app, 'other.example'));
    assert.equal(contains(app, '*.external.example'), false);
    assert.equal(entry(app).get_text(), '');
    assert.equal(item(app).menu.isOpen, true);
    await app.press(sectionLabel);
    assert.ok(visible(servers));
    app.stop();
});

test('shows an empty General list and explains when it becomes active in Selective mode', async () => {
    const app = await start();
    await expand(app, {output: generalList()}, {output: 'Current exclusion mode is SELECTIVE'});
    assert.ok(contains(app, 'No exclusions in General mode'));
    assert.ok(contains(app, 'Selective mode is active'));
    assert.ok(contains(app, 'when General mode is active'));
    assert.deepEqual(exclusionCalls(app), [showArgs, selectArgs]);
    app.stop();
});

test('rejects invalid input and a duplicate submission, then keeps the prior list on a failed verification', async () => {
    const app = await start();
    await expand(app, {output: generalList('old.example')});
    entry(app).set_text('example.com other.org');
    add(app).emit('clicked');
    await app.settle();
    assert.ok(contains(app, 'Enter one ASCII domain'));
    assert.equal(entry(app).get_text(), 'example.com other.org');
    assert.deepEqual(exclusionCalls(app), [showArgs, selectArgs]);
    entry(app).set_text('example.com');
    app.commands.push({deferred: true}, {output: generalList('old.example')});
    add(app).emit('clicked');
    add(app).emit('clicked');
    entry(app).clutter_text.emit('activate');
    assert.equal(add(app).reactive, false);
    assert.equal(entry(app).clutter_text.editable, false);
    assert.deepEqual(exclusionCalls(app), [showArgs, selectArgs, addArgs]);
    app.processes.at(-1).complete();
    await app.settle();
    assert.ok(contains(app, 'is missing from the General exclusion list'));
    assert.ok(contains(app, 'old.example'));
    assert.equal(add(app).reactive, true);
    assert.equal(entry(app).get_text(), 'example.com');
    app.stop();
});

test('an unreadable list displays an error and reopening retrieves a fresh list', async () => {
    const app = await start();
    await expand(app, {success: false, output: 'Permission denied'}, {output: 'Unknown mode'});
    assert.ok(contains(app, 'Permission denied'));
    assert.equal(contains(app, 'No exclusions'), false);
    assert.equal(add(app).reactive, true);
    await app.press(sectionLabel);
    await expand(app, {output: generalList('changed.example')});
    assert.ok(contains(app, 'changed.example'));
    assert.equal(contains(app, 'Permission denied'), false);
    app.stop();
});

test('responses from a previous expansion cannot replace the reopened list or mode hint', async () => {
    const app = await start();
    await expand(app, {deferred: true, output: generalList('stale.example')},
        {deferred: true, output: 'Current exclusion mode is SELECTIVE'});
    const previous = app.processes.slice(-2);
    assert.equal(add(app).reactive, false);
    entry(app).set_text('example.com');
    entry(app).clutter_text.emit('activate');
    assert.deepEqual(exclusionCalls(app), [showArgs, selectArgs]);
    await app.press(sectionLabel);
    await expand(app, {output: generalList('current.example')});
    for (const process of previous) process.complete();
    await app.settle();
    assert.ok(contains(app, 'current.example'));
    assert.equal(contains(app, 'stale.example'), false);
    assert.equal(contains(app, 'Selective mode is active'), false);
    app.stop();
});

test('closing the VPN menu discards the draft and reopening waits for a pending save to be confirmed', async () => {
    const app = await start();
    await expand(app);
    entry(app).set_text('unsent.example');
    app.toggle.menu.close();
    await expand(app);
    assert.equal(entry(app).get_text(), '');
    entry(app).set_text('example.com');
    app.commands.push({deferred: true}, {output: generalList('example.com')}, {output: 'Disconnected'});
    add(app).emit('clicked');
    const write = app.processes.at(-1);
    app.toggle.menu.close();
    await expand(app, {output: generalList('example.com', 'new.external.example')});
    assert.equal(add(app).reactive, false);
    assert.deepEqual(exclusionCalls(app), [showArgs, selectArgs, showArgs, selectArgs, addArgs]);
    write.complete();
    await app.settle();
    assert.ok(contains(app, 'example.com'));
    assert.ok(contains(app, 'new.external.example'));
    assert.equal(add(app).reactive, true);
    assert.deepEqual(exclusionCalls(app), [showArgs, selectArgs, showArgs, selectArgs, addArgs, showArgs, showArgs, selectArgs]);
    app.stop();
});

for (const failing of [false, true]) test(`late list completion after shutdown leaves destroyed actors alone (failure=${failing})`, async () => {
    const app = await start();
    await expand(app, {deferred: true, output: generalList('late.example'), success: !failing});
    const request = app.processes.at(-2);
    const widgets = actorsIn(app);
    app.stop();
    request.complete();
    await app.settle();
    assert.ok(widgets.every(actor => actor.destroyed));
    assert.ok(!app.actors.some(actor => actor.text === 'late.example'));
});

test('a late write after shutdown is cancelled without reading or displaying a list', async () => {
    const app = await start();
    await expand(app);
    entry(app).set_text('example.com');
    app.commands.push({deferred: true});
    add(app).emit('clicked');
    const write = app.processes.at(-1);
    app.stop();
    assert.equal(write.forced, true);
    write.complete();
    await app.settle();
    assert.deepEqual(exclusionCalls(app), [showArgs, selectArgs, addArgs]);
    assert.equal(app.notifications.length, 0);
});

test('connection startup blocks a write and an active write blocks connection changes', async () => {
    const app = await start();
    app.commands.push({deferred: true, output: 'OK'});
    await app.click();
    const connect = app.processes.at(-1);
    await expand(app);
    entry(app).set_text('example.com');
    add(app).emit('clicked');
    await app.settle();
    assert.ok(contains(app, 'Wait for the current VPN operation'));
    connect.complete();
    await app.settle();
    app.advance(30);
    app.commands.push({deferred: true}, {output: generalList('example.com')});
    add(app).emit('clicked');
    const write = app.processes.at(-1), count = app.calls.length;
    await app.click();
    await app.press('⚡ Connect to fastest server');
    assert.equal(app.calls.length, count);
    write.complete();
    await app.settle();
    assert.equal(app.calls.at(-1).argv[1], 'status');
    app.stop();
});

test('an interactive disconnect retry and exclusion writes remain serialized', async () => {
    const app = await start({programs: {'adguardvpn-cli': '/cli', ptyxis: '/ptyxis'}});
    app.commands.push({output: 'Connected to Miami'});
    await app.refresh();
    app.commands.push({success: false, output: 'Password required'}, {output: 'Connected to Miami'});
    await app.click();
    await expand(app);
    entry(app).set_text('example.com');
    app.commands.push({deferred: true}, {output: generalList('example.com')}, {output: 'Connected to Miami'});
    add(app).emit('clicked');
    const write = app.processes.at(-1);
    await app.press('Retry in Terminal');
    assert.ok(app.calls.every(call => call.argv[0] !== '/ptyxis'));
    write.complete();
    await app.settle();
    await app.press('Retry in Terminal');
    assert.equal(app.startTerminalAction(), true);
    app.advance(11);
    await app.checkTerminalAction();
    entry(app).set_text('other.example');
    add(app).emit('clicked');
    await app.settle();
    assert.ok(contains(app, 'Wait for the current VPN operation'));
    await app.finishTerminalAction();
    app.stop();
});
