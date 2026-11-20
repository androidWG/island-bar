// Runtime noise-texture generation. Uniform light/dark grain is written as a
// small PNG and used as a background-image, which St clips to border-radius.

import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {getScaleFactor} from './geometry.js';

const DEBOUNCE_MS = 250;
const SIZE_TOLERANCE = 2;
const MAX_FILES = 12;

function removeTree(path) {
    const file = Gio.File.new_for_path(path);
    let info;
    try {
        info = file.query_info('standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    } catch {
        return;
    }

    if (info.get_file_type() !== Gio.FileType.DIRECTORY) {
        try {
            file.delete(null);
        } catch { /* best effort */ }
        return;
    }

    let enumerator = null;
    try {
        enumerator = file.enumerate_children('standard::name,standard::type',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        let child;
        while ((child = enumerator.next_file(null)) !== null) {
            const childPath = GLib.build_filenamev([path, child.get_name()]);
            if (child.get_file_type() === Gio.FileType.DIRECTORY)
                removeTree(childPath);
            else
                Gio.File.new_for_path(childPath).delete(null);
        }
    } catch { /* best effort */ } finally {
        try {
            enumerator?.close(null);
        } catch { /* already closed */ }
    }

    try {
        file.delete(null);
    } catch { /* best effort */ }
}

export class Grain {
    constructor(settings, onChange) {
        this._settings = settings;
        this._onChange = onChange;
        this._dir = null;
        this._entries = [];
        this._pending = [];
        this._timeoutId = 0;
        this._destroyed = false;
    }

    enable() {
        this._dir = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'island-bar']);
        removeTree(this._dir);
        try {
            GLib.mkdir_with_parents(this._dir, 0o755);
        } catch (e) {
            console.error(`island-bar: could not create grain directory: ${e}`);
            this._dir = null;
        }
    }

    // Returns a usable PNG path or null when the texture is still being made.
    // Width/height are logical capsule pixels; the PNG is generated at
    // size * scale_factor.
    getPath(width, height) {
        if (this._destroyed || !this._dir || this._settings.grainAmount <= 0)
            return null;

        const scale = getScaleFactor();
        const w = Math.max(1, Math.round(width * scale));
        const h = Math.max(1, Math.round(height * scale));

        const cached = this._entries.find(entry => entry.scale === scale &&
            Math.abs(entry.w - w) <= SIZE_TOLERANCE &&
            Math.abs(entry.h - h) <= SIZE_TOLERANCE);
        if (cached)
            return cached.path;

        const pending = this._pending.find(entry => entry.scale === scale &&
            Math.abs(entry.w - w) <= SIZE_TOLERANCE &&
            Math.abs(entry.h - h) <= SIZE_TOLERANCE);
        if (!pending) {
            this._pending.push({w, h, scale});
            this._schedule();
        }
        return null;
    }

    _schedule() {
        if (this._timeoutId || this._destroyed)
            return;
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DEBOUNCE_MS, () => {
            this._timeoutId = 0;
            this._generate();
            return GLib.SOURCE_REMOVE;
        });
    }

    _generate() {
        if (this._destroyed || this._settings.grainAmount <= 0) {
            this._pending = [];
            return;
        }

        const pending = this._pending;
        this._pending = [];
        let generated = false;
        for (const item of pending) {
            if (this._entries.some(entry => entry.scale === item.scale &&
                Math.abs(entry.w - item.w) <= SIZE_TOLERANCE &&
                Math.abs(entry.h - item.h) <= SIZE_TOLERANCE))
                continue;

            const path = GLib.build_filenamev([
                this._dir,
                `noise-${item.w}x${item.h}@${item.scale}.png`,
            ]);
            try {
                const buffer = this._makePng(item.w, item.h);
                if (!GLib.file_set_contents(path, buffer))
                    continue;
                this._entries.push({...item, path});
                generated = true;
            } catch (e) {
                console.error(`island-bar: noise generation failed: ${e}`);
            }
        }

        if (generated) {
            this._prune();
            this._onChange?.();
        }
    }

    _prune() {
        if (!this._dir)
            return;

        const files = [];
        let enumerator = null;
        try {
            enumerator = Gio.File.new_for_path(this._dir).enumerate_children(
                'standard::name,standard::type,time::modified',
                Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
            let info;
            while ((info = enumerator.next_file(null)) !== null) {
                if (info.get_file_type() !== Gio.FileType.REGULAR)
                    continue;
                const name = info.get_name();
                if (!name.startsWith('noise-') || !name.endsWith('.png'))
                    continue;
                files.push({
                    path: GLib.build_filenamev([this._dir, name]),
                    mtime: info.get_attribute_uint64('time::modified'),
                });
            }
        } catch { /* best effort */ } finally {
            try {
                enumerator?.close(null);
            } catch { /* already closed */ }
        }

        if (files.length <= MAX_FILES)
            return;

        files.sort((a, b) => b.mtime - a.mtime);
        for (const file of files.slice(MAX_FILES)) {
            try {
                Gio.File.new_for_path(file.path).delete(null);
            } catch { /* best effort */ }
            this._entries = this._entries.filter(entry => entry.path !== file.path);
        }
    }

    _makePng(w, h) {
        const rowstride = w * 4;
        const pixels = new Uint8Array(rowstride * h);
        const alpha = Math.round(this._settings.grainAmount * 0.35 * 255);

        for (let i = 0; i < pixels.length; i += 4) {
            const value = Math.floor(Math.random() * 256);
            pixels[i] = value;
            pixels[i + 1] = value;
            pixels[i + 2] = value;
            pixels[i + 3] = alpha;
        }

        const pixbuf = GdkPixbuf.Pixbuf.new_from_bytes(new GLib.Bytes(pixels),
            GdkPixbuf.Colorspace.RGB, true, 8, w, h, rowstride);
        const [ok, buffer] = pixbuf.save_to_bufferv('png', [], []);
        if (!ok)
            throw new Error('PNG encoding failed');
        return buffer;
    }

    destroy() {
        this._destroyed = true;
        this._onChange = null;
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        this._pending = [];
        this._entries = [];
        if (this._dir) {
            removeTree(this._dir);
            this._dir = null;
        }
    }
}