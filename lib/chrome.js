// Shared chrome-actor setup for capsules and maxBar.
//
// GNOME 50's LayoutManager.addChrome() only accepts affectsStruts and
// trackFullscreen (affectsInputRegion was removed; non-reactive chrome actors
// do not steal input). Older shells accepted affectsInputRegion, so pass it
// only when the API supports it.

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export function addCapsuleActor(actor) {
    const params = {affectsStruts: false, trackFullscreen: true};
    try {
        Main.layoutManager.addChrome(actor, {...params, affectsInputRegion: false});
    } catch (e) {
        if (!/affectsInputRegion/.test(String(e.message)))
            throw e;
        // The first attempt may already have added the actor to uiGroup before
        // Params.parse rejected the extra key; undo that before retrying.
        if (actor.get_parent() === Main.uiGroup)
            Main.uiGroup.remove_child(actor);
        Main.layoutManager.addChrome(actor, params);
    }

    if (Main.layoutManager.panelBox.get_parent() === Main.uiGroup)
        Main.uiGroup.set_child_below_sibling(actor, Main.layoutManager.panelBox);
}