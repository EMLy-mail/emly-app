import type { email as mailfmt } from "#lib/wailsjs/go/models.js";
import type { AttachmentSource } from "#lib/utils/mail/attachment-source.js";
import { SetCurrentMailFilePath } from "#lib/wailsjs/go/main/App.js";

// color: every mail tab gets its own and the attachment tabs opened from it
// inherit it, so the tab strip can show which mail an attachment belongs to.
export type AppTab =
    | { id: string; type: "email"; color: string; email: mailfmt.Data; filePath?: string }
    // source: attachment reference (bytes fetched as a Blob when the tab is
    // shown) or base64 already in hand ("Old Pre-loading" mode).
    | { id: string; type: "pdf";   color: string; filename: string; source: AttachmentSource }
    | { id: string; type: "image"; color: string; filename: string; source: AttachmentSource };

// Keep EmailTab exported for any existing consumers
export type EmailTab = Extract<AppTab, { type: "email" }>;

// Assigned in this order: the hand-picked colors first, then generated hues
// (mid-range lightness, visible on both the light and the dark theme).
const TAB_GROUP_COLORS = [
    "#1a8ecc", "#ccad00", "#cc1a70", "#000000", "#7d47a7", "#cccccc", "#ccc326",
    ...[250, 60, 150, 330, 195, 25, 290, 110].map((hue) => `oklch(0.68 0.16 ${hue})`),
];

class MailState {
    tabs = $state<AppTab[]>([]);
    activeTabId = $state<string | null>(null);

    get currentEmail(): mailfmt.Data | null {
        if (this.tabs.length === 0 || !this.activeTabId) return null;
        const tab = this.tabs.find(t => t.id === this.activeTabId);
        return tab?.type === "email" ? tab.email : null;
    }

    // Keeps the Go-side "current mail file" (used by bug reports) pointed at
    // whichever tab is actually active, instead of drifting to a stale tab.
    private syncCurrentMailFilePath() {
        const tab = this.tabs.find(t => t.id === this.activeTabId);
        const filePath = tab?.type === "email" ? (tab.filePath ?? "") : "";
        SetCurrentMailFilePath(filePath).catch(() => {});
    }

    setParams(email: mailfmt.Data | null, filePath?: string) {
        if (!email) {
            this.clear();
            return;
        }
        const id = crypto.randomUUID();
        this.tabs = [{ id, type: "email", color: TAB_GROUP_COLORS[0], email, filePath }];
        this.activeTabId = id;
        this.syncCurrentMailFilePath();
    }

    addTab(email: mailfmt.Data, filePath?: string): string {
        const id = crypto.randomUUID();
        const color = this.leastUsedGroupColor();
        this.tabs = [...this.tabs, { id, type: "email", color, email, filePath }];
        this.activeTabId = id;
        this.syncCurrentMailFilePath();
        return id;
    }

    // Adds an attachment tab to the group of the mail it is opened from (always
    // the active tab): same color, placed right after the group's last tab.
    private addAttachmentTab(type: "pdf" | "image", filename: string, source: AttachmentSource): string {
        const id = crypto.randomUUID();
        const openerIdx = this.tabs.findIndex(t => t.id === this.activeTabId);
        const color = this.tabs[openerIdx]?.color ?? this.leastUsedGroupColor();
        let insertAt = openerIdx === -1 ? this.tabs.length : openerIdx + 1;
        while (this.continuesGroup(insertAt)) insertAt++;
        this.tabs = this.tabs.toSpliced(insertAt, 0, { id, type, color, filename, source });
        this.activeTabId = id;
        this.syncCurrentMailFilePath();
        return id;
    }

    // True if the tab at index belongs to the same group as the one before it.
    // A mail always starts a new group, even if colors repeat.
    continuesGroup(index: number): boolean {
        const tab = this.tabs[index];
        return !!tab && tab.type !== "email" && tab.color === this.tabs[index - 1]?.color;
    }

    private leastUsedGroupColor(): string {
        const uses = (color: string) =>
            this.tabs.filter(t => t.color === color).length;
        return TAB_GROUP_COLORS.reduce((best, color) =>
            uses(color) < uses(best) ? color : best
        );
    }

    addPDFTab(filename: string, source: AttachmentSource): string {
        return this.addAttachmentTab("pdf", filename, source);
    }

    addImageTab(filename: string, source: AttachmentSource): string {
        return this.addAttachmentTab("image", filename, source);
    }

    updateTabEmail(tabId: string, email: mailfmt.Data) {
        this.tabs = this.tabs.map(t =>
            t.id === tabId && t.type === "email" ? { ...t, email } : t
        );
    }

    removeTab(id: string) {
        const idx = this.tabs.findIndex(t => t.id === id);
        if (idx === -1) return;
        const newTabs = this.tabs.filter(t => t.id !== id);
        this.tabs = newTabs;
        if (this.activeTabId === id) {
            this.activeTabId = newTabs[Math.max(0, idx - 1)]?.id ?? newTabs[0]?.id ?? null;
            this.syncCurrentMailFilePath();
        }
    }

    setActiveTab(id: string) {
        this.activeTabId = id;
        this.syncCurrentMailFilePath();
    }

    closeAllTabs() {
        this.clear();
    }

    closeOtherTabs(id: string) {
        const keep = this.tabs.find(t => t.id === id);
        if (!keep) return;
        this.tabs = [keep];
        this.activeTabId = id;
    }

    closeTabsToLeft(id: string) {
        const idx = this.tabs.findIndex(t => t.id === id);
        if (idx === -1) return;
        const newTabs = this.tabs.slice(idx);
        this.tabs = newTabs;
        if (!newTabs.some(t => t.id === this.activeTabId)) {
            this.activeTabId = id;
        }
    }

    closeTabsToRight(id: string) {
        const idx = this.tabs.findIndex(t => t.id === id);
        if (idx === -1) return;
        const newTabs = this.tabs.slice(0, idx + 1);
        this.tabs = newTabs;
        if (!newTabs.some(t => t.id === this.activeTabId)) {
            this.activeTabId = id;
        }
    }

    clear() {
        this.tabs = [];
        this.activeTabId = null;
        this.syncCurrentMailFilePath();
    }

    getAllTabs() {
        return this.tabs;
    }

    getActiveTabId() {
        return this.activeTabId;
    }
}

export const mailState = new MailState();
