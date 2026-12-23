import Clutter from 'gi://Clutter';
import St from 'gi://St';

export function createVerticalBoxLayout(properties: Partial<St.BoxLayout.ConstructorProps> = {}): St.BoxLayout {
    // GNOME Shell 48 added orientation and GNOME Shell 51 removed vertical.
    const direction = St.BoxLayout.find_property('orientation')
        ? {orientation: Clutter.Orientation.VERTICAL}
        : {vertical: true};
    return new St.BoxLayout({...properties, ...direction});
}
