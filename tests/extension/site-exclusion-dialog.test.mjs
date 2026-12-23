import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createEnvironment} from './gnome-environment.mjs';

const action = 'Add Site Exclusion…';
const addArgs = ['site-exclusions', 'add', '--for-mode', 'general', 'example.com'];
const showArgs = ['site-exclusions', 'show', '--for-mode', 'general'];
const savedList = 'Exclusions for GENERAL mode:\nexample.com';
const exclusionCalls = app => app.calls.filter(call => call.argv[1] === 'site-exclusions')
    .map(call => Array.from(call.argv.slice(1)));

async function start(options) {
    const app = await createEnvironment(options);
    app.commands.push({output: 'Disconnected'}, {output: 'US  United States  Miami  10 ms'});
    return app.start();
}

async function open(app, mode = 'GENERAL') {
    app.commands.push({output: `Current exclusion mode is ${mode}`});
    await app.press(action);
    return app.dialogs.at(-1);
}

test('opens one native dialog, focuses Domain and saves the verified domain from the keyboard', async () => {
    const app = await start();
    const dialog = await open(app);
    assert.equal(dialog.initialKeyFocus.label_actor.text, 'Domain');
    assert.equal(dialog.initialKeyFocus.hint_text, 'example.com');
    await app.press(action);
    assert.equal(app.dialogs.length, 1);
    assert.ok(app.actors.some(actor => actor.description?.includes('bypass the VPN in General mode')));
    dialog.initialKeyFocus.set_text(' Example.COM. ');
    app.commands.push({output: 'Successfully added 1 exclusion'}, {output: savedList});
    dialog.initialKeyFocus.clutter_text.emit('activate');
    await app.settle();
    assert.deepEqual(exclusionCalls(app), [['site-exclusions', 'mode'], addArgs, showArgs]);
    assert.match(app.notifications.at(-1)[1], /example\.com is in the General exclusion list/);
    assert.equal(dialog.destroyed, true);
    assert.equal(app.calls.at(-1).argv[1], 'status');
    app.stop();
});

const button = (dialog, label) => dialog.buttons.find(({info}) => info.label === label).button;
const textIn = (dialog, text) => dialog.contentLayout.children.some(child => child.text?.includes(text));

test('Selective mode explains the General list and errors retain input without a duplicate write', async () => {
    const app = await start();
    const dialog = await open(app, 'SELECTIVE');
    assert.ok(app.actors.some(actor => actor.description?.includes('Selective mode is active')));
    const add = button(dialog, 'Add');
    dialog.initialKeyFocus.set_text('example.com other.org');
    add.emit('clicked');
    await app.settle();
    assert.ok(textIn(dialog, 'Enter one ASCII domain'));
    assert.equal(dialog.initialKeyFocus.get_text(), 'example.com other.org');
    assert.deepEqual(exclusionCalls(app), [['site-exclusions', 'mode']]);

    dialog.initialKeyFocus.set_text('example.com');
    app.commands.push({deferred: true, success: false, output: 'Permission denied'}, {output: 'Exclusions for GENERAL mode:'});
    add.emit('clicked');
    add.emit('clicked');
    dialog.initialKeyFocus.clutter_text.emit('activate');
    assert.equal(add.reactive, false);
    assert.equal(dialog.initialKeyFocus.clutter_text.editable, false);
    assert.equal(button(dialog, 'Cancel').label, 'Close');
    assert.deepEqual(exclusionCalls(app), [['site-exclusions', 'mode'], addArgs]);
    app.processes.at(-1).complete();
    await app.settle();
    assert.ok(textIn(dialog, 'Permission denied'));
    assert.equal(dialog.initialKeyFocus.get_text(), 'example.com');
    assert.equal(add.reactive, true);
    assert.equal(dialog.initialKeyFocus.clutter_text.editable, true);
    assert.equal(button(dialog, 'Cancel').label, 'Cancel');
    assert.equal(app.notifications.length, 0);

    app.commands.push({success: false, output: 'Could not reapply settings'}, {output: savedList});
    add.emit('clicked');
    await app.settle();
    assert.deepEqual(exclusionCalls(app), [['site-exclusions', 'mode'], addArgs, showArgs, addArgs, showArgs]);
    assert.match(app.notifications.at(-1)[1], /example\.com is in the General exclusion list/);
    assert.equal(dialog.destroyed, true);
    app.stop();
});

for (const method of ['Cancel', 'Escape']) test(`${method} before saving closes the dialog without a write`, async () => {
    const app = await start();
    const dialog = await open(app);
    dialog.initialKeyFocus.set_text('example.com');
    if (method === 'Escape') dialog.pressKey(0xff1b);
    else button(dialog, 'Cancel').emit('clicked');
    assert.equal(dialog.destroyed, true);
    button(dialog, 'Cancel').emit('clicked');
    button(dialog, 'Add').emit('clicked');
    await app.settle();
    assert.deepEqual(exclusionCalls(app), [['site-exclusions', 'mode']]);
    const reopened = await open(app);
    assert.notEqual(reopened, dialog);
    assert.equal(reopened.initialKeyFocus.get_text(), '');
    app.stop();
});

test('a late mode reply cannot update a closed dialog or its replacement', async () => {
    const app = await start();
    app.commands.push({deferred: true, output: 'Current exclusion mode is SELECTIVE'});
    await app.press(action);
    const old = app.dialogs.at(-1), mode = app.processes.at(-1);
    const description = old.contentLayout.children[0];
    old.pressKey(0xff1b);
    const dialog = await open(app, 'UNKNOWN');
    mode.complete();
    await app.settle();
    assert.ok(description.description.includes('bypass the VPN in General mode'));
    assert.ok(dialog.contentLayout.children[0].description.includes('bypass the VPN in General mode'));
    assert.ok(!app.actors.some(actor => actor.description?.includes('Selective mode is active')));
    app.stop();
});

for (const disable of [false, true]) test(`late save result does not publish after ${disable ? 'extension shutdown' : 'closing the form'}`, async () => {
    const app = await start();
    const dialog = await open(app);
    dialog.initialKeyFocus.set_text('example.com');
    app.commands.push({deferred: true}, {output: savedList});
    button(dialog, 'Add').emit('clicked');
    const addProcess = app.processes.at(-1);
    const feedback = dialog.contentLayout.children.find(child => child.text === 'Saving exclusion…');
    assert.ok(feedback);
    if (disable) app.stop();
    else button(dialog, 'Cancel').emit('clicked');
    assert.equal(dialog.destroyed, true);
    assert.equal(addProcess.forced, disable);
    addProcess.complete();
    await app.settle();
    const expected = [['site-exclusions', 'mode'], addArgs];
    if (!disable) expected.push(showArgs);
    assert.deepEqual(exclusionCalls(app), expected);
    assert.equal(app.notifications.length, 0);
    assert.equal(feedback.text, 'Saving exclusion…');
    if (!disable) app.stop();
});

test('does not save during connection startup or start VPN operations during a save', async () => {
    const app = await start();
    app.commands.push({deferred: true, output: 'OK'});
    await app.click();
    const connect = app.processes.at(-1);
    // Opening the form reads mode while the connection command is pending.
    const dialog = await open(app);
    dialog.initialKeyFocus.set_text('example.com');
    button(dialog, 'Add').emit('clicked');
    await app.settle();
    assert.ok(textIn(dialog, 'Wait for the current VPN operation'));
    app.commands.push({output: 'Disconnected'});
    connect.complete();
    await app.settle();
    button(dialog, 'Add').emit('clicked');
    await app.settle();
    assert.deepEqual(exclusionCalls(app), [['site-exclusions', 'mode']]);
    assert.ok(textIn(dialog, 'Wait for the current VPN operation'));

    app.advance(30);
    app.commands.push({deferred: true}, {output: savedList});
    button(dialog, 'Add').emit('clicked');
    const save = app.processes.at(-1), count = app.calls.length;
    assert.equal(app.toggle.reactive, false);
    await app.click();
    await app.press('⚡ Connect to fastest server');
    await app.press('Connect to lowest-ping server in United States');
    assert.equal(app.calls.length, count);
    save.complete();
    await app.settle();
    assert.deepEqual(exclusionCalls(app), [['site-exclusions', 'mode'], addArgs, showArgs]);
    assert.equal(app.calls.at(-1).argv[1], 'status');
    assert.equal(app.toggle.reactive, true);
    app.stop();
});

test('a terminal retry cannot start another VPN mutation during a save', async () => {
    const app = await start({programs: {'adguardvpn-cli': '/cli', ptyxis: '/ptyxis'}});
    await app.click();
    await app.finishTerminalAction(false);
    const dialog = await open(app);
    dialog.initialKeyFocus.set_text('example.com');
    app.commands.push({deferred: true}, {output: savedList});
    button(dialog, 'Add').emit('clicked');
    const save = app.processes.at(-1);
    const count = app.calls.length;
    await app.click();
    await app.press('Retry in Terminal');
    assert.equal(app.calls.length, count);
    save.complete();
    await app.settle();
    await app.press('Retry in Terminal');
    assert.equal(app.calls.at(-1).argv[0], '/ptyxis');
    app.stop();
});

test('failure to open the modal releases it and starts no CLI commands', async () => {
    const app = await start({dialogOpenFails: true});
    await app.press(action);
    assert.equal(app.dialogs[0].destroyed, true);
    assert.match(app.notifications.at(-1)[1], /Could not open the site exclusion dialog/);
    assert.deepEqual(exclusionCalls(app), []);
    await app.press(action);
    assert.equal(app.dialogs.length, 2);
    app.stop();
});

test('a terminal retry blocks VPN changes even after the terminal launcher returns', async () => {
    const app = await start({programs: {'adguardvpn-cli': '/cli', ptyxis: '/ptyxis'}});
    app.commands.push({output: 'Connected to Miami'});
    await app.refresh();
    app.commands.push({success: false, output: 'Password required'}, {output: 'Connected to Miami'});
    await app.click();
    await app.press('Retry in Terminal');
    const dialog = await open(app);
    dialog.initialKeyFocus.set_text('example.com');
    button(dialog, 'Add').emit('clicked');
    await app.settle();
    assert.deepEqual(exclusionCalls(app), [['site-exclusions', 'mode']]);
    assert.ok(textIn(dialog, 'Wait for the current VPN operation'));
    assert.equal(app.startTerminalAction(), true);
    app.advance(11);
    await app.checkTerminalAction();
    button(dialog, 'Add').emit('clicked');
    await app.settle();
    assert.deepEqual(exclusionCalls(app), [['site-exclusions', 'mode']]);
    await app.finishTerminalAction();
    app.commands.push({}, {output: savedList});
    button(dialog, 'Add').emit('clicked');
    await app.settle();
    assert.deepEqual(exclusionCalls(app), [['site-exclusions', 'mode'], addArgs, showArgs]);
    app.stop();
});
