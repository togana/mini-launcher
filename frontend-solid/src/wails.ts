import { Call, Events } from "@wailsio/runtime";

export type View = {
  id: string;
  name: string;
  glyph: string;
  placeholder: string;
  empty: string;
  preview: boolean;
  removable: boolean;
};

export type Item = {
  plugin: string;
  id: string;
  title: string;
  subtitle?: string;
  icon?: string;
  thumb?: string;
  glyph?: string;
  time?: string;
  action?: string;
  data?: string;
};

export type PreviewContent = { text?: string; image?: string; left?: string; right?: string };

export type Shortcut = { id: string; label: string; accelerator: string; keys: string[]; isDefault: boolean };
export type Choice = { value: number; label: string };
export type Option = {
  plugin: string;
  id: string;
  label: string;
  glyph?: string;
  value: number;
  default: number;
  choices: Choice[];
  note?: string;
};
export type SettingsView = { shortcuts: Shortcut[]; options: Option[]; summary: string; dir: string };
export type OptionResult = { applied: boolean; warning: string };

const call = <T,>(method: string, ...args: unknown[]) =>
  Call.ByName("main.Service." + method, ...args) as Promise<T>;

export const api = {
  views: () => call<View[]>("Views"),
  search: (view: string, query: string) => call<Item[] | null>("Search", view, query),
  preview: (plugin: string, id: string) => call<PreviewContent>("Preview", plugin, id),
  run: (plugin: string, id: string, data: string) => call<void>("Run", plugin, id, data),
  remove: (plugin: string, id: string) => call<void>("Remove", plugin, id),
  show: (view: string) => call<void>("Show", view),
  hide: (token: number) => call<void>("Hide", token),
  settings: () => call<SettingsView>("Settings"),
  setOption: (plugin: string, option: string, value: number, confirmed: boolean) =>
    call<OptionResult>("SetOption", plugin, option, value, confirmed),
  setShortcut: (id: string, accelerator: string) => call<void>("SetShortcut", id, accelerator),
  resetShortcut: (id: string) => call<void>("ResetShortcut", id),
  suspendShortcuts: () => call<void>("SuspendShortcuts"),
  resumeShortcuts: () => call<void>("ResumeShortcuts"),
};

export const on = (name: string, handler: (data: any) => void) =>
  Events.On(name, (event: { data: any }) => handler(event.data));

export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
