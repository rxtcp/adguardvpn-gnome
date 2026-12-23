import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

export async function createEnvironment(options = {}) {
    const calls = [], notifications = [], warnings = [], timers = new Map();
    const processes = [], actors = [], commands = [];
    let clock = 1_000_000, nextId = 1, saved = options.saved, cancelled = false;
    const cancelHandlers = new Map();
    const terminalDirectories = new Set();
    class Actor {
        constructor(properties = {}) {
            this.children = []; this.handlers = new Map(); this.visible = true;
            this.reactive = true; this.checked = false; this.destroyed = false;
            Object.assign(this, properties); actors.push(this);
            if (properties.child) this.children.push(properties.child);
        }
        add_child(child) { this.children.push(child); child.parent = this; }
        insert_child_at_index(child, index) { this.children.splice(index, 0, child); child.parent = this; }
        get_children() { return [...this.children]; }
        connect(signal, callback) {
            const handlers = this.handlers.get(signal) ?? [];
            handlers.push(callback);
            this.handlers.set(signal, handlers);
            return nextId++;
        }
        emit(signal, ...args) {
            let result;
            for (const callback of this.handlers.get(signal) ?? [])
                result = callback(this, ...args);
            return result;
        }
        hide() { this.visible = false; }
        show() { this.visible = true; }
        destroy() {
            this.destroyed = true;
            this.emit('destroy');
            if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
            for (const child of [...this.children]) child.destroy();
        }
        set_child(child) { this.add_child(child); }
        set_policy(...policy) { this.policy = policy; }
        set_activatable(activatable) { this.activatable = activatable; }
        set_height(height) { this.height = height; }
        get_vadjustment() { return {set_value: value => { this.scroll = value; }}; }
    }
    const orientation = {HORIZONTAL: 0, VERTICAL: 1};
    const shellVersion = options.shellVersion ?? 51;
    class BoxLayout extends Actor {
        static find_property(name) {
            if (name === 'vertical' && shellVersion < 51) return {name};
            if (name === 'orientation' && shellVersion >= 48) return {name};
            return null;
        }
        constructor(properties = {}) {
            for (const name of ['vertical', 'orientation']) {
                if (name in properties && !BoxLayout.find_property(name))
                    throw new Error(`No property ${name} on StBoxLayout`);
            }
            super(properties);
        }
        get isVertical() {
            return this.vertical === true || this.orientation === orientation.VERTICAL;
        }
    }
    class Label extends Actor {
        constructor(properties) { super(properties); this.clutter_text = new Actor(); }
    }
    class Entry extends Label {
        get_text() { return this.text ?? ''; }
        set_text(text) { this.text = text; }
    }
    class Menu extends Actor {
        constructor() {
            super();
            this.box = new Actor();
            this.add_child(this.box);
            this.actions = [];
            this.isOpen = false;
        }
        get actor() { return this; }
        addMenuItem(item, position) {
            const before = this.box.children.filter(child => child.isMenuItem)[position];
            const index = before ? this.box.children.indexOf(before) : this.box.children.length;
            item.isMenuItem = true;
            this.box.insert_child_at_index(item, index);
            if (item.menu) this.box.insert_child_at_index(item.menu, index + 1);
        }
        addAction(text, callback) {
            const action = new Actor({text, callback});
            this.box.add_child(action);
            this.actions.push(action);
            return action;
        }
        open() {
            if (this.isOpen) return;
            this.isOpen = true;
            this.show();
            this.emit('open-state-changed', true);
        }
        close() {
            if (!this.isOpen) return;
            this.isOpen = false;
            this.emit('open-state-changed', false);
            this.hide();
        }
    }
    class PopupSubMenuMenuItem extends Actor {
        constructor(text) {
            super({accessible_name: text, label: {text}});
            this.menu = new Menu();
            this.menu.hide();
            this.connect('clicked', () => this.setSubmenuShown(!this.menu.isOpen));
        }
        setSubmenuShown(shown) {
            if (shown) this.menu.open();
            else this.menu.close();
        }
    }
    class Toggle extends Actor {
        constructor(properties) { super(properties); this.menu = new Menu(); this.add_child(this.menu); }
    }
    class Indicator extends Actor {
        constructor() { super(); this.quickSettingsItems = []; }
        _addIndicator() { const icon = new Actor(); this.add_child(icon); return icon; }
    }
    class Cancellable {
        cancelled = false;
        handlerIds = new Set();
        connect(callback) {
            const id = nextId++;
            cancelHandlers.set(id, callback);
            this.handlerIds.add(id);
            return id;
        }
        disconnect(id) { cancelHandlers.delete(id); this.handlerIds.delete(id); }
        is_cancelled() { return this.cancelled; }
        cancel() {
            this.cancelled = cancelled = true;
            for (const id of this.handlerIds) cancelHandlers.get(id)();
        }
    }
    const program = name => {
        if (options.programs) return options.programs[name] ?? null;
        return name === 'adguardvpn-cli' ? '/bin/adguardvpn-cli' : null;
    };
    const Gio = {
        Cancellable, FileIcon: Actor, SubprocessFlags: {NONE: 0, STDOUT_PIPE: 1, STDERR_PIPE: 2},
        File: {new_for_path: path => ({query_exists: () => terminalDirectories.has(path) || (options.files ?? []).includes(path)})},
        Subprocess: {new(argv, flags) {
            calls.push({argv, flags});
            const response = commands.shift() ?? (argv.includes('status')
                ? {output: 'Disconnected'} : {output: ''});
            if (response.spawnError) throw new Error(response.spawnError);
            const process = {
                forced: false,
                force_exit() { this.forced = true; },
                get_successful() { return response.success !== false; },
                wait_check_async(_cancel, callback) { queueMicrotask(() => callback(this, {})); },
                wait_check_finish() { if (response.waitError) throw new Error(response.waitError); },
                communicate_utf8_finish() {
                    if (response.finishError) throw new Error(response.finishError);
                    return [true, response.output ?? null, response.stderr ?? null];
                },
                communicate_utf8_async(_input, _cancel, callback) {
                    this.complete = () => callback(this, {});
                    if (!response.deferred) queueMicrotask(this.complete);
                },
            };
            processes.push(process); return process;
        }},
    };
    const GLib = {
        PRIORITY_DEFAULT: 0, SOURCE_REMOVE: false, SOURCE_CONTINUE: true,
        find_program_in_path: program, get_monotonic_time: () => clock,
        get_user_config_dir: () => '/config', build_filenamev: parts => parts.join('/'),
        dir_make_tmp() {
            const path = options.retryDirectory ?? `/tmp/retry-${nextId++}`;
            terminalDirectories.add(path);
            return path;
        },
        rmdir(path) {
            if ([...terminalDirectories].some(directory => directory.startsWith(`${path}/`))) return -1;
            return terminalDirectories.delete(path) ? 0 : -1;
        },
        path_get_dirname: path => path.slice(0, path.lastIndexOf('/')),
        mkdir_with_parents(path, mode) {
            if (path.endsWith('/pending')) {
                if (options.retryDirectoryError) return -1;
                terminalDirectories.add(path);
                return 0;
            }
            if (options.saveError) throw new Error('Read-only');
            this.mkdir = {path, mode};
            return 0;
        },
        file_get_contents() { if (saved === undefined) throw new Error('Missing'); return [true, new TextEncoder().encode(saved)]; },
        file_set_contents(_path, content) { saved = content; },
        timeout_add_seconds(_priority, seconds, callback) { const id = nextId++; timers.set(id, {seconds, callback}); return id; },
        Source: {remove: id => timers.delete(id)},
    };
    let indicator;
    const Main = {
        notify: (...args) => notifications.push(args),
        layoutManager: {primaryMonitor: options.noMonitor ? null : {height: options.height ?? 900}},
        panel: {statusArea: {quickSettings: {addExternalIndicator: value => { indicator = value; }}}},
    };
    const gi = {Gio, GLib, GObject: {registerClass: type => type},
        Clutter: {ActorAlign: {CENTER: 1}, Orientation: orientation}, Pango: {WrapMode: {CHAR: 1}},
        St: {BoxLayout, Bin: Actor, Icon: Actor, Label, Entry, Button: Actor, ScrollView: Actor,
            PolicyType: {NEVER: 0, AUTOMATIC: 1}}};
    const extensionBase = class { constructor() { this.dir = {get_child: () => ({get_child: () => ({})})}; } };
    const imports = {
        'resource:///org/gnome/shell/extensions/extension.js': {Extension: extensionBase},
        'resource:///org/gnome/shell/ui/main.js': Main,
        'resource:///org/gnome/shell/ui/popupMenu.js': {PopupMenuSection: Menu, PopupSubMenuMenuItem,
            PopupSeparatorMenuItem: class extends Actor { constructor(text) { super(); this.label = {text}; } }},
        'resource:///org/gnome/shell/ui/quickSettings.js': {QuickMenuToggle: Toggle, SystemIndicator: Indicator},
    };
    const context = vm.createContext({TextDecoder, TextEncoder,
        console: {warn: text => warnings.push(text), error: text => warnings.push(text)}});
    const modules = new Map();
    function load(url) {
        const key = String(url);
        if (!modules.has(key))
            modules.set(key, createModule(key));
        return modules.get(key);
    }
    async function createModule(key) {
        if (key.startsWith('gi://') || key.startsWith('resource:')) {
            const exports = key.startsWith('gi://') ? {default: gi[key.slice(5)]} : imports[key];
            if (!exports) throw new Error(`Unexpected GNOME import: ${key}`);
            return new vm.SyntheticModule(Object.keys(exports), function () {
                for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
            }, {context, identifier: key});
        }
        const source = await readFile(new URL(key), 'utf8');
        return new vm.SourceTextModule(source, {context, identifier: key});
    }
    const link = (specifier, parent) => load(specifier.startsWith('.') ? new URL(specifier, parent.identifier) : specifier);
    async function evaluate(path) {
        const module = await load(new URL(`../../dist/${path}`, import.meta.url));
        if (module.status === 'unlinked') await module.link(link);
        if (module.status !== 'evaluated') await module.evaluate();
        return module.namespace;
    }
    const entry = await evaluate('extension.js');
    const namespace = {...entry};
    const importModule = evaluate;
    if (options.includeFunctions) {
        for (const path of ['domain/cli-output.js', 'domain/preferences.js', 'domain/locations.js',
            'domain/status.js', 'platform/preference-store.js', 'platform/subprocess.js', 'platform/terminal.js'])
            Object.assign(namespace, await importModule(path));
    }
    const extension = new entry.default();
    const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };
    return {
        calls, notifications, warnings, timers, processes, commands, actors, Gio, GLib,
        entry: {namespace}, importModule, settle, createMenu: () => new Menu(),
        get saved() { return saved; }, get indicator() { return indicator; },
        get toggle() { return indicator.quickSettingsItems[0]; },
        get cancelled() { return cancelled; }, get cancelHandlerCount() { return cancelHandlers.size; },
        advance(seconds) { clock += seconds * 1_000_000; },
        startTerminalAction() {
            const directory = calls.findLast(call => call.flags === 0).argv.at(-4);
            if (!terminalDirectories.delete(`${directory}/pending`)) return false;
            terminalDirectories.add(`${directory}/running`);
            return true;
        },
        async finishTerminalAction(success = true) {
            const directory = calls.findLast(call => call.flags === 0).argv.at(-4);
            terminalDirectories.delete(`${directory}/pending`);
            terminalDirectories.delete(`${directory}/running`);
            if (success) terminalDirectories.delete(directory);
            else terminalDirectories.add(`${directory}/failed`);
            await this.checkTerminalAction();
        },
        async checkTerminalAction() {
            const [id, timer] = [...timers].find(([, timer]) => timer.seconds === 1);
            if (!timer.callback()) timers.delete(id);
            await settle();
        },
        terminalDirectories,
        async start() { extension.enable(); await settle(); return this; },
        stop() { extension.disable(); },
        async click() { this.toggle.emit('clicked'); await settle(); },
        async refresh() { await this.toggle.refresh(); await settle(); },
        async press(text) {
            const actions = actors.flatMap(actor => actor.actions ?? []);
            const action = actions.find(action => !action.destroyed && action.visible && action.text === text);
            if (action) action.callback();
            else {
                const button = actors.find(actor => !actor.destroyed && actor.handlers.has('clicked') &&
                    (actor.accessible_name === text || actor.children.some(child => child.text === text || child.children?.some(label => label.text === text))));
                if (!button) throw new Error(`Button not found: ${text}`);
                button.emit('clicked');
            }
            await settle();
        },
    };
}

export const plain = value => JSON.parse(JSON.stringify(value));
