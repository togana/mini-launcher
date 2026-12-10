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
};

const call = <T,>(method: string, ...args: unknown[]) =>
  Call.ByName("main.Service." + method, ...args) as Promise<T>;

export const api = {
  views: () => call<View[]>("Views"),
  search: (view: string, query: string) => call<Item[] | null>("Search", view, query),
  run: (plugin: string, id: string) => call<void>("Run", plugin, id),
  remove: (plugin: string, id: string) => call<void>("Remove", plugin, id),
  hide: () => call<void>("Hide"),
  modeChanged: (mode: string) => call<void>("ModeChanged", mode),
};

export const on = (name: string, handler: (data: any) => void) =>
  Events.On(name, (event: { data: any }) => handler(event.data));

export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
