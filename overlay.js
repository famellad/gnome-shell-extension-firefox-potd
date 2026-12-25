// SPDX-License-Identifier: LGPL-2.1-or-later
/**
 * Desktop attribution overlay: a camera icon inside a white ring next to the
 * photo author's name, parked in ONE of the four screen corners (setting
 * `overlay-corner`), above the wallpaper and below every app window.
 * The pill is reactive: left clicking it shows a toast with the full attribution
 * and opens the Commons file page in the default browser. Right clicking opens
 * the settings for this extension.
 */

import St from 'gi://St';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const MARGIN_X = 32;
const DEFAULT_VOFFSET = 28;

// Hover zoom: DISABLED. I think Clutter flattens semi-transparent actors into an
// offscreen bitmap at natural size during a scale transform, so any upscale
// magnifies cached pixels (bilinear smear) instead of re-rendering the vectors
// - and clearing offscreen_redirect did NOT fix it either. The workaround
// that prevents the blurriness is still in the TODO list for future me to have fun.
const HOVER_SCALE = 1.0; // Keep at 1.0 because something in the draw chain just flattens the vectors into a bitmap and the scaling looks like ass.
const SCALE_MS = 300;
// Icon + author-label actor-level opacity: symbolic St.Icon ignores inherited
// color alpha, and St kept dropping the CSS color transition for the label on
// descendant-hover (it snapped to white instantly). So BOTH dim values are
// tweened here - CSS only ever carries solid white.
const ICON_ALPHA_IDLE = 115;   // matches the 0.45-ish alphas used in the CSS
const ICON_ALPHA_HOVER = 255;

export class AttributionOverlay {
    // Static data only: actors are built in enable(), per the lifecycle rule.
    constructor() {
        this._actor = null;
        this._label = null;
        this._bgGroup = null;
        this._author = '';
        this._corner = 'bottom-left';
        this._voffset = DEFAULT_VOFFSET;
        // Visibility gate for the "Show attribution" toggle.
        this._visible = true;
    }

    enable() {
        this._icon = new St.Icon({
            icon_name: 'camera-photo-symbolic',
            icon_size: 16,
            // Light-background readability shadow - alpha tunable in stylesheet.css (.potd-ring-icon).
            style_class: 'potd-ring-icon',
        });
        // Symbolic icons ignore inherited color alpha - actor-level opacity is
        // the only reliable translucency.
        this._icon.opacity = ICON_ALPHA_IDLE;

        // White circumference around the icon - perimeter only, via CSS.
        // reactive+track_hover so .potd-ring:hover actually fires; clicks
        // still bubble up to the pill's button-press handler.
        this._ring = new St.Bin({ style_class: 'potd-ring', reactive: true });
        this._ring.set_track_hover(true);
        this._ring.set_child(this._icon);

        this._label = new St.Label({ text: '', y_align: 0.5, reactive: true,
                                     style_class: 'potd-author' });
        // Label alpha lives HERE (after construction) - dimming is JS-side
        // because St drops the CSS color transition on descendant-hover.
        this._label.opacity = ICON_ALPHA_IDLE;
        this._label.set_track_hover(true);

        // Reactive so the pill can be clicked.
        this._actor = new St.BoxLayout({
            style_class: 'potd-attribution',
            reactive: true,
        });
        
        // Blur fix attempt for the hover scale - clearing the redirect flag
        // to force a redraw did NOT work (session 31, placebo confirmed), and
        // the scaling itself is disabled anyway. Parked here until a real
        // workaround exists:
        // this._actor.offscreen_redirect = 0;

        // The :hover pseudo-class only fires when hover tracking is on - set
        // via the method, since dashed-property constructor keys are risky.
        this._actor.set_track_hover(true);
        this._clickId = this._actor.connect('button-press-event', (_a, event) => {
            // Right-click opens the settings dialog; left (and anything else)
            // fires the primary attribution handler. Use the NUMERIC button id
            // (3 == secondary/right - get_button() is 1/2/3 for L/M/R), NOT a
            // BUTTON3_MASK & get_state(): the mask form does not reliably fire
            // on this build and every click fell through to the primary path.
            if (event.get_button() === 3 && this._onSecondaryClick) {
                this._onSecondaryClick();
                return Clutter.EVENT_STOP;
            }
            if (this._onClick)
                this._onClick();
        });

        // Zoom in on hover, back out on leave. Easing scale_x/scale_y is the
        // shell-sanctioned way - CSS has no scale property worth trusting.
        // The icon's fade-to-white rides along HERE: St.Icon ignores inherited
        // color alpha, so only actor-level opacity works; ring/text brightness
        // is pure CSS (see .potd-attribution:hover descendant rules).
        this._enterId = this._actor.connect('enter-event', () => {
            // DISABLED - offscreen-redirect blur makes any upscale look bad
            // (see HOVER_SCALE comment above). Uncomment when a crisp-scaling
            // workaround exists:
            // this._actor.ease({
            //     scale_x: HOVER_SCALE,
            //     scale_y: HOVER_SCALE,
            //     duration: SCALE_MS,
            //     mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            // });
            this._icon.ease({
                opacity: ICON_ALPHA_HOVER,
                duration: SCALE_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
            this._label.ease({
                opacity: ICON_ALPHA_HOVER,
                duration: SCALE_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
            // St won't transition text-shadow on descendant-hover, so the
            // shadow is REMOVED by class swap (instant; the dark hover pill
            // makes it moot anyway).
            this._label.add_style_class_name('hovered');
        });
        
        // And the opposite for un-hovering
        this._leaveId = this._actor.connect('leave-event', () => {
            // DISABLED - offscreen-redirect blur (see HOVER_SCALE comment).
            // this._actor.ease({
            //     scale_x: 1.0,
            //     scale_y: 1.0,
            //     duration: SCALE_MS,
            //     mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            // });
            this._icon.ease({
                opacity: ICON_ALPHA_IDLE,
                duration: SCALE_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
            this._label.ease({
                opacity: ICON_ALPHA_IDLE,
                duration: SCALE_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
            this._label.remove_style_class_name('hovered'); // You could even say we're... Unhovering it
        });

        // Default order for left-hand corners: icon LEFT of the name.
        this._actor.add_child(this._ring);
        this._actor.add_child(this._label);

        // Z-order recipe used by desktop-widget extensions (gridgets et al):
        // parent the pill into Main.layoutManager._backgroundGroup - itself a
        // child of window_group[0] holding ONLY wallpaper actors. Living one
        // level below app windows means mutter can reshuffle window_group's
        // children on workspace/window switches without ever lifting us above
        // them (index-pinning inside window_group lost that fight). Overview
        // hides us for free via the parent chain.
        this._bgGroup = Main.layoutManager._backgroundGroup;
        this._bgGroup.add_child(this._actor);

        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => {
            // _updateBackgrounds re-appends fresh wallpaper actors, which would
            // land AFTER us and paint over the pill - re-pin to top of the
            // background stack whenever monitors change.
            const kids = this._bgGroup.get_children();
            if (kids[kids.length - 1] !== this._actor)
                this._bgGroup.set_child_at_index(this._actor, kids.length - 1);
            if (this._author) {
                this.reposition(); // We shufflin'
            }
        });

        // Strut timing fix: work-area rectangles only reflect panel struts
        // AFTER the panel has been allocated and struts flushed. Measuring
        // once at enable() gives different positions depending on login order,
        // so react to 'workareas-changed' (the same signal the shell's own
        // MonitorConstraint uses) - every strut change re-places us.
        this._workAreasId = global.display.connect('workareas-changed', () => {
            this.reposition();
        });

        if (this._author) {
            // Restore across enable/disable cycles.
            this.setAuthor(this._author);
        } else {
            this.reposition();
        }
    }

    /** Show the overlay with @name, or hide it when empty. */
    setAuthor(name) {
        this._author = name || '';
        // The label text lives HERE - don't lose it.
        if (this._label)
            this._label.text = this._author;
        this._updateVisibility();
        if (this._author)
            this.reposition();
    }

    /** "Show attribution" toggle. Author is remembered while hidden. */
    setShowOverlay(show) {
        this._visible = !!show;
        this._updateVisibility();
        if (this._visible && this._author)
            this.reposition();
    }

    _updateVisibility() {
        const show = !!this._author && this._visible;
        if (show)
            this._actor.show();
        else
            this._actor.hide(); // Duh
    }

    /** Corner + vertical offset from settings ('overlay-corner', 'attribution-voffset'). */
    setPlacement(corner, voffset) {
        const valid = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
        this._corner = valid.includes(corner) ? corner : 'bottom-left';
        this._voffset = typeof voffset === 'number' && voffset >= 0 ? Math.round(voffset) : DEFAULT_VOFFSET;

        // Anchor the scale pivot at the OUTER edge of whichever corner we sit
        // in, so the eventual zoom always grows toward screen center. If I ever get around to that.
        const anchors = {
            'top-left': [0, 0],
            'top-right': [1, 0],
            'bottom-left': [0, 1],
            'bottom-right': [1, 1],
        };
        const [px, py] = anchors[this._corner];
        // Method form takes two floats (mutter docs); the Graphene.Point
        // object is only for the ctor/property style. Kept so a re-enabled
        // hover scale grows toward screen center:
        this._actor.set_pivot_point(px, py);

        // Right-hand corners want the camera icon to the RIGHT of the name:
        // swap by moving one child to index 0. Only reorder on actual change.
        // NOTE: the method is set_child_at_index - there IS NO reorder_child
        const right = this._corner === 'top-right' || this._corner === 'bottom-right';
        if (right && this._actor.get_children()[0] !== this._label) {
            this._actor.set_child_at_index(this._label, 0);
        } else if (!right && this._actor.get_children()[0] !== this._ring) {
            this._actor.set_child_at_index(this._ring, 0);
        }

        this.reposition();
    }

    /** Place the pill in its corner: MARGIN_X from a vertical border and
     *  @voffset px from the nearest horizontal one (top corners -> top edge). */
    reposition() {
        // We get the work area, this considers panel/dock struts.
        const rect = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        if (!rect) {
            return;
        }

        // Preferred sizes before any allocation exists yet.
        const [, w] = this._actor.get_preferred_width(-1);
        const [, h] = this._actor.get_preferred_height(-1);

        const rightSide = this._corner === 'top-right' || this._corner === 'bottom-right';
        const topCorner = this._corner === 'top-left' || this._corner === 'top-right';

        const x = rightSide
            ? rect.x + rect.width - w - MARGIN_X
            : rect.x + MARGIN_X;
        const y = topCorner
            ? rect.y + this._voffset
            : rect.y + rect.height - h - this._voffset;

        this._actor.set_position(x, y);
    }

    /** Callback fired when the pill is clicked with the primary button. */
    setClickHandler(fn) {
        this._onClick = fn;
    }

    /** Optional callback for secondary-button (right-click) - settings dialog. */
    setSecondaryClickHandler(fn) {
        this._onSecondaryClick = fn;
    }

    // Cleanup
    disable() {
        if (this._monitorsId) {
            Main.layoutManager.disconnect(this._monitorsId);
            this._monitorsId = null;
        }
        if (this._workAreasId) {
            global.display.disconnect(this._workAreasId);
            this._workAreasId = null;
        }
        if (this._actor) {
            for (const id of [this._clickId, this._enterId, this._leaveId]) {
                if (id)
                    this._actor.disconnect(id);
            }
        }
        this._clickId = null;
        this._enterId = null;
        this._leaveId = null;
        this._onClick = null;
        this._onSecondaryClick = null;
        if (this._actor) {
            this._bgGroup.remove_child(this._actor);
            this._actor.destroy();
            this._actor = null;
            this._label = null;
            this._ring = null;
            this._icon = null;
            this._bgGroup = null;
        }
    }
}
