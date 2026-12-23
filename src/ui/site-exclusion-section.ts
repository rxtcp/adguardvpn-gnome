import Pango from 'gi://Pango';
import St from 'gi://St';
import {PopupSubMenuMenuItem} from 'resource:///org/gnome/shell/ui/popupMenu.js';
import type {QuickToggleMenu} from 'resource:///org/gnome/shell/ui/quickSettings.js';
import type {SiteExclusions} from '../application/site-exclusions.js';
import {errorMessage} from '../domain/cli-output.js';
import {createVerticalBoxLayout} from './box-layout.js';

const GENERAL_DESCRIPTION = 'Sites in this list bypass the VPN in General mode.';

export class SiteExclusionSection {
    private readonly item = new PopupSubMenuMenuItem('Exclusions');
    private readonly entry = new St.Entry({hint_text: 'example.com', can_focus: true, x_expand: true});
    private readonly addButton = new St.Button({
        style_class: 'button icon-button',
        child: new St.Icon({icon_name: 'list-add-symbolic'}),
        accessible_name: 'Add site exclusion',
        reactive: false,
        can_focus: true,
    });
    private readonly description = new St.Label();
    private readonly feedback = new St.Label();
    private readonly list = createVerticalBoxLayout({style: 'spacing: 4px;'});
    private readonly scroll = new St.ScrollView({overlay_scrollbars: true});
    private open = false;
    private revision = 0;
    private pendingSave: ReturnType<SiteExclusions['add']> | null = null;

    constructor(menu: QuickToggleMenu, private readonly exclusions: SiteExclusions, onExpanded: (open: boolean) => void) {
        const content = createVerticalBoxLayout({style: 'padding: 8px 12px; spacing: 6px;'});
        const label = new St.Label({text: 'Domain'});
        const input = new St.BoxLayout({style: 'spacing: 6px;'});
        this.entry.label_actor = label;
        input.add_child(this.entry);
        input.add_child(this.addButton);
        this.description.clutter_text.line_wrap = true;
        this.feedback.clutter_text.line_wrap = true;
        this.scroll.set_policy(St.PolicyType.NEVER, St.PolicyType.AUTOMATIC);
        this.scroll.set_child(this.list);
        content.add_child(this.description);
        content.add_child(label);
        content.add_child(input);
        content.add_child(this.feedback);
        content.add_child(this.scroll);
        this.item.menu.box.add_child(content);
        menu.addMenuItem(this.item, 1);

        this.entry.clutter_text.set_activatable(true);
        this.entry.clutter_text.connect('activate', () => { void this.submit(); });
        this.addButton.connect('clicked', () => { void this.submit(); });
        this.item.menu.connect('open-state-changed', (_submenu, open: boolean) => {
            this.open = open;
            const revision = ++this.revision;
            onExpanded(open);
            if (open) {
                this.entry.set_text('');
                this.description.text = GENERAL_DESCRIPTION;
                this.scroll.hide();
                this.showFeedback('Loading exclusions…');
                this.setEditable(false);
                void this.load(revision);
            }
        });
        menu.connect('open-state-changed', (_menu, open: boolean) => {
            if (!open)
                this.item.setSubmenuShown(false);
        });
        this.item.connect('destroy', () => { this.open = false; });
    }

    private async load(revision: number): Promise<void> {
        if (this.pendingSave) {
            await Promise.allSettled([this.pendingSave]);
            if (!this.isCurrent(revision))
                return;
        }
        const list = this.exclusions.readGeneralList();
        void this.exclusions.readMode().then(mode => {
            if (this.isCurrent(revision) && mode === 'selective')
                this.description.text = 'Selective mode is active. These exclusions take effect when General mode is active.';
        });
        try {
            const entries = await list;
            if (this.isCurrent(revision)) {
                this.showEntries(entries);
                this.feedback.hide();
            }
        } catch (error) {
            if (this.isCurrent(revision))
                this.showFeedback(`Could not load exclusions: ${errorMessage(error)}`);
        } finally {
            if (this.isCurrent(revision))
                this.setEditable(true);
        }
    }

    private async submit(): Promise<void> {
        if (!this.open || !this.addButton.reactive)
            return;
        const revision = this.revision;
        this.setEditable(false);
        this.showFeedback('Saving exclusion…');
        const save = this.pendingSave = this.exclusions.add(this.entry.get_text());
        try {
            const {domain, entries} = await save;
            if (this.isCurrent(revision)) {
                this.showEntries(entries);
                this.entry.set_text('');
                this.showFeedback(`${domain} is in the General list.`);
            }
        } catch (error) {
            if (this.isCurrent(revision))
                this.showFeedback(errorMessage(error));
        } finally {
            this.pendingSave = null;
            if (this.isCurrent(revision))
                this.setEditable(true);
        }
    }

    private isCurrent(revision: number): boolean {
        return this.open && revision === this.revision;
    }

    private setEditable(editable: boolean): void {
        this.entry.clutter_text.editable = editable;
        this.addButton.reactive = editable;
    }

    private showFeedback(text: string): void {
        this.feedback.text = text;
        this.feedback.show();
    }

    private showEntries(entries: readonly string[]): void {
        for (const child of this.list.get_children())
            child.destroy();
        for (const text of entries.length ? entries : ['No exclusions in General mode.']) {
            const label = new St.Label({text});
            label.clutter_text.line_wrap = true;
            label.clutter_text.line_wrap_mode = Pango.WrapMode.CHAR;
            this.list.add_child(label);
        }
        this.scroll.set_height(Math.min(104, Math.max(entries.length, 1) * 24));
        this.scroll.get_vadjustment().set_value(0);
        this.scroll.show();
    }
}
