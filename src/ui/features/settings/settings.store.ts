import { create } from "zustand";
import type { SettingsTab } from "./settings.types";

/**
 * One settings modal for the whole app.
 *
 * The gear lives in the sidebar footer, but the accounts card also has a
 * settings button, and the modal is a portal on <body> anyway. A tiny store
 * beats threading props through the shell: anything can open it on a tab.
 */

interface AppSettingsState {
  isOpen: boolean;
  activeTab: SettingsTab;
  openSettings: (tab?: SettingsTab) => void;
  setActiveTab: (tab: SettingsTab) => void;
  closeSettings: () => void;
}

export const useAppSettings = create<AppSettingsState>((set) => ({
  isOpen: false,
  activeTab: "general",
  openSettings: (tab) =>
    set((state) => ({ isOpen: true, activeTab: tab ?? state.activeTab })),
  setActiveTab: (activeTab) => set({ activeTab }),
  closeSettings: () => set({ isOpen: false }),
}));
