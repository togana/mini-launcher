import { Show } from "solid-js";
import { css, cva } from "../../styled-system/css";
import { Preview } from "../features/launcher/preview";
import { rowId } from "../features/launcher/create-launcher";
import { EmptyMessage, ResultList } from "../features/launcher/result-list";
import { SettingsPanel } from "../features/settings/settings-panel";
import { Hints } from "../ui/hints";
import { createPanel } from "./create-panel";
import { Header } from "./header";

// 画面全体の組み立て。状態と操作は createPanel が持ち、ここは並べるだけ。
export function App() {
  const panel = createPanel();
  const { launcher, settings } = panel;
  const preview = () => !!panel.view()?.preview;

  return (
    <div class={styles.shell}>
      <Header
        glyph={panel.glyph()}
        inSettings={panel.inSettings()}
        placeholder={panel.view()?.placeholder ?? ""}
        activeDescendant={launcher.items().length ? rowId(launcher.selected()) : undefined}
        views={panel.views()}
        mode={panel.mode()}
        inputRef={panel.bindInput}
        onInput={launcher.refresh}
        onMode={panel.switchMode}
        onSettings={panel.toggleSettings}
      />

      <main class={styles.main({ preview: preview() })}>
        <ResultList
          items={launcher.items()}
          selected={launcher.selected()}
          now={launcher.result().at}
          compact={preview()}
          hidden={panel.inSettings()}
          onHover={launcher.hover}
          onPick={panel.pick}
        />
        <Preview shown={launcher.shown()} now={launcher.result().at} visible={preview()} ref={launcher.bindPreviewBody} />
        <Show when={!launcher.items().length && !panel.inSettings() && launcher.result().message}>
          {(message) => <EmptyMessage text={message()} />}
        </Show>
        <SettingsPanel settings={settings} visible={panel.inSettings()} listRef={panel.bindSettingsList} />
      </main>

      <Hints hints={panel.hints().list} escape={panel.hints().escape} flash={panel.hints().flash} />
    </div>
  );
}

const styles = {
  shell: css({ display: "grid", gridTemplateRows: "58px minmax(0, 1fr) 30px", height: "100%" }),
  main: cva({
    base: {
      position: "relative",
      display: "grid",
      gridTemplateColumns: "minmax(0, 1fr)",
      gridTemplateRows: "minmax(0, 1fr)",
      minHeight: 0,
    },
    variants: { preview: { true: { gridTemplateColumns: "300px minmax(0, 1fr)" } } },
  }),
};
