import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const root = path.resolve(import.meta.dirname, "../../..");

describe("web header phone buttons", () => {
  const shell = readFileSync(path.join(root, "web/src/components/AppShell.tsx"), "utf8");
  const settings = readFileSync(path.join(root, "web/src/components/SettingsPanel.tsx"), "utf8");

  it("settings is in the header with an aria label; icon-only below sm", () => {
    assert.ok(shell.includes(`aria-label="הגדרות"`), "missing aria-label הגדרות");
    assert.ok(
      shell.includes(`<span className="hidden sm:inline">הגדרות</span>`),
      "label הגדרות not hidden on phones",
    );
    assert.equal(shell.match(/className="h-5 w-5 sm:hidden"/g)?.length, 1);
  });

  it("puts sign-out in Settings, not next to Settings in the header", () => {
    assert.ok(!shell.includes(`aria-label="התנתק"`), "sign-out should not be in the header");
    assert.match(settings, /onLogout/);
    assert.match(settings, />\s*התנתק\s*</);
  });
});
