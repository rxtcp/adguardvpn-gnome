import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {MessageDialogContent} from 'resource:///org/gnome/shell/ui/dialog.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ModalDialog} from 'resource:///org/gnome/shell/ui/modalDialog.js';
import {errorMessage} from '../domain/cli-output.js';
import type {SiteExclusions} from '../application/site-exclusions.js';

const GENERAL_DESCRIPTION = 'Sites in this list bypass the VPN in General mode.';

export class SiteExclusionDialog {
    private readonly dialog = new ModalDialog();
    private readonly heading = new MessageDialogContent({title: 'Add Site Exclusion', description: GENERAL_DESCRIPTION});
    private readonly entry = new St.Entry({hint_text: 'example.com', can_focus: true, x_expand: true});
    private readonly feedback = new St.Label({style_class: 'modal-dialog-description'});
    private readonly addButton: St.Button;
    private readonly cancelButton: St.Button;
    private closed = false;
    private submitting = false;

    constructor(private readonly exclusions: SiteExclusions, onDestroy: () => void) {
        const domainLabel = new St.Label({text: 'Domain'});
        this.entry.label_actor = domainLabel;
        this.feedback.clutter_text.line_wrap = true;
        this.feedback.hide();

        const content = this.dialog.contentLayout;
        content.add_child(this.heading);
        content.add_child(domainLabel);
        content.add_child(this.entry);
        content.add_child(this.feedback);
        this.entry.clutter_text.set_activatable(true);
        this.entry.clutter_text.connect('activate', () => { void this.submit(); });
        this.cancelButton = this.dialog.addButton({label: 'Cancel', key: Clutter.KEY_Escape, action: () => this.close()});
        this.addButton = this.dialog.addButton({label: 'Add', default: true, action: () => { void this.submit(); }});
        this.dialog.setInitialKeyFocus(this.entry);
        this.dialog.connect('destroy', () => {
            this.closed = true;
            onDestroy();
        });
    }

    open(): void {
        if (!this.dialog.open()) {
            this.dialog.destroy();
            Main.notify('AdGuard VPN', 'Could not open the site exclusion dialog.');
            return;
        }
        void this.loadMode();
    }

    close(): void {
        if (this.closed)
            return;
        this.closed = true;
        this.dialog.close();
    }

    private async loadMode(): Promise<void> {
        const mode = await this.exclusions.readMode();
        if (!this.closed && mode === 'selective')
            this.heading.description = 'Selective mode is active. This exclusion takes effect when General mode is active.';
    }

    private async submit(): Promise<void> {
        if (this.closed || this.submitting)
            return;
        this.submitting = true;
        this.addButton.reactive = false;
        this.entry.clutter_text.editable = false;
        this.cancelButton.label = 'Close';
        this.feedback.text = 'Saving exclusion…';
        this.feedback.show();
        try {
            const domain = await this.exclusions.add(this.entry.get_text());
            if (this.closed)
                return;
            Main.notify('AdGuard VPN', `${domain} is in the General exclusion list.`);
            this.close();
        } catch (error) {
            if (this.closed)
                return;
            this.feedback.text = errorMessage(error);
            this.submitting = false;
            this.addButton.reactive = true;
            this.entry.clutter_text.editable = true;
            this.cancelButton.label = 'Cancel';
        }
    }
}
