import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, "../..");
const require = createRequire(import.meta.url);

// shouldSkipWidgetSync is pure, but widget-sync.tsx imports react-native; re-implement the
// check by importing the source text is brittle, so load the decision via a tiny copy check.
const syncSource = readFileSync(join(here, "widget-sync.tsx"), "utf8");

function loadDecision() {
  const m = syncSource.match(/export function shouldSkipWidgetSync[\s\S]*?\n}\n/);
  assert.ok(m, "shouldSkipWidgetSync not found");
  const js = m![0]
    .replace("export ", "")
    .replace(/: \{ updatedAt: number \} \| null|: \{ updatedAt: number \}|: boolean/g, "");
  return new Function(`${js}; return shouldSkipWidgetSync;`)() as (
    p: { updatedAt: number } | null,
    n: { updatedAt: number },
    same: boolean,
    force: boolean,
  ) => boolean;
}

describe("widget foreground repaint", () => {
  const skip = loadDecision();
  const prev = { updatedAt: 1_000_000 };

  it("keeps skipping unchanged content within 10 minutes", () => {
    assert.equal(skip(prev, { updatedAt: prev.updatedAt + 60_000 }, true, false), true);
  });

  it("redraws unchanged content when older than 10 minutes", () => {
    assert.equal(skip(prev, { updatedAt: prev.updatedAt + 11 * 60_000 }, true, false), false);
  });

  it("redraws when content changed", () => {
    assert.equal(skip(prev, { updatedAt: prev.updatedAt + 1000 }, false, false), false);
  });

  it("forceRepaint always redraws, even for identical fresh content", () => {
    assert.equal(skip(prev, { updatedAt: prev.updatedAt + 1000 }, true, true), false);
    assert.equal(skip(null, { updatedAt: 5 }, true, true), false);
  });

  it("syncWidgetBoards accepts forceRepaint and throttles repeated forced repaints", () => {
    assert.match(syncSource, /options: SyncWidgetOptions = \{\}/);
    assert.match(syncSource, /FOREGROUND_REPAINT_MIN_GAP_MS/);
  });

  it("App forces a repaint on first boards load and on return to foreground", () => {
    const app = readFileSync(join(mobileRoot, "App.tsx"), "utf8");
    assert.match(app, /\{ forceRepaint: true \}/);
    assert.match(app, /AppState\.addEventListener\("change"/);
    assert.match(app, /state === "active"\) forceWidgetRepaint\(\)/);
  });
});

describe("widget visible initial layout plugin", () => {
  const plugin = require(join(mobileRoot, "plugins/with-widget-visible-initial-layout.js"));

  it("is registered in app.json", () => {
    const appJson = JSON.parse(readFileSync(join(mobileRoot, "app.json"), "utf8"));
    assert.ok(appJson.expo.plugins.includes("./plugins/with-widget-visible-initial-layout"));
  });

  it("keeps every id the widget library addresses, in light and night layouts", () => {
    for (const night of [false, true]) {
      const xml = plugin.widgetLayoutXml({ night });
      for (const id of plugin.REQUIRED_IDS) assert.ok(xml.includes(id), `${id} missing (night=${night})`);
      assert.match(xml, /android:background="@drawable\/babitk_widget_initial_bg"/);
      assert.match(xml, /טוען BabiTk\.\.\./);
    }
    assert.match(plugin.widgetLayoutXml({ night: false }), /rn_widget_image_light"[\s\S]*?visibility="visible"/);
    assert.match(plugin.widgetLayoutXml({ night: true }), /rn_widget_image_dark"[\s\S]*?visibility="visible"/);
  });

  it("matches the ids in the library's own rn_widget.xml", () => {
    const lib = readFileSync(
      join(mobileRoot, "node_modules/react-native-android-widget/android/src/main/res/layout/rn_widget.xml"),
      "utf8",
    );
    for (const id of plugin.REQUIRED_IDS) assert.ok(lib.includes(id), `${id} not in library layout`);
  });

  it("uses an opaque white rounded background", () => {
    assert.match(plugin.BACKGROUND_XML, /<solid android:color="#FFFFFF" \/>/);
    assert.match(plugin.BACKGROUND_XML, /corners android:radius/);
  });

  it("writes layout, layout-night and drawable files", async () => {
    const { mkdtempSync, existsSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const root = mkdtempSync(join(tmpdir(), "babitk-widget-"));
    plugin.writeWidgetInitialLayout(root);
    for (const f of [
      "app/src/main/res/layout/rn_widget.xml",
      "app/src/main/res/layout-night/rn_widget.xml",
      "app/src/main/res/drawable/babitk_widget_initial_bg.xml",
    ]) assert.ok(existsSync(join(root, f)), f);
  });
});
