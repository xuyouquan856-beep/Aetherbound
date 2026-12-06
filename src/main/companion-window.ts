import { globalShortcut, type BrowserWindow } from "electron";
import type { SettingsRepository } from "../backend/storage/settings-repository.js";
import type { CompanionPreferences, CompanionState } from "../shared/contracts.js";
import { channels } from "../shared/ipc.js";

export class CompanionWindow {
  private registered?: string;
  private window?: BrowserWindow;
  private applying = false;
  private hiddenByShortcut = false;
  private registrationFailed = false;

  constructor(private readonly settings: SettingsRepository) {}

  attach(window: BrowserWindow) {
    this.window = window;
    this.hiddenByShortcut = false;
    this.configureShortcut(this.settings.getCompanion());
    this.apply(this.settings.getCompanion());
    window.on("always-on-top-changed", (_event, pinned) => {
      if (this.applying || this.window !== window) return;
      this.settings.saveCompanion({ ...this.settings.getCompanion(), pinned });
      this.publish();
    });
    window.on("show", () => { this.hiddenByShortcut = false; });
  }

  get(): CompanionState {
    return { preferences: this.settings.getCompanion(), shortcutAvailable: !this.registrationFailed };
  }

  update(patch: Partial<CompanionPreferences>): CompanionState {
    const current = this.settings.getCompanion();
    const next = { ...current, ...patch };
    if (patch.bossEnabled !== undefined || patch.bossKey !== undefined) {
      if (!this.configureShortcut(next)) return { preferences: current, shortcutAvailable: false };
    }
    this.settings.saveCompanion(next);
    this.apply(next);
    this.publish();
    return this.get();
  }

  private configureShortcut(preferences: CompanionPreferences): boolean {
    const next = preferences.bossEnabled ? preferences.bossKey : undefined;
    if (next && next !== this.registered) {
      try { this.registrationFailed = !globalShortcut.register(next, () => this.toggleVisibility()); }
      catch { this.registrationFailed = true; }
      if (this.registrationFailed) return false;
    }
    if (this.registered && this.registered !== next) globalShortcut.unregister(this.registered);
    this.registered = next;
    this.registrationFailed = false;
    return true;
  }

  private apply(preferences: CompanionPreferences) {
    const window = this.window;
    if (!window || window.isDestroyed()) return;
    this.applying = true;
    try {
      window.setAlwaysOnTop(preferences.pinned);
      window.setOpacity(preferences.opacity / 100);
    } finally { this.applying = false; }
  }

  private toggleVisibility() {
    const window = this.window;
    if (!window || window.isDestroyed()) return;
    if (this.hiddenByShortcut || !window.isVisible() || window.isMinimized()) {
      if (window.isMinimized()) window.restore();
      window.show();
    } else {
      this.hiddenByShortcut = true;
      window.hide();
    }
  }

  private publish() {
    const window = this.window;
    if (window && !window.isDestroyed()) window.webContents.send(channels.companionChanged, this.get());
  }
}
