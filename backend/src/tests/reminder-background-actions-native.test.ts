import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  REMINDER_ACTION_DONE,
  REMINDER_ACTION_SNOOZE_HOUR,
  REMINDER_ACTION_SNOOZE_TOMORROW,
  REMINDER_CATEGORY_BUTTONS,
  REMINDER_CATEGORY_NOTE,
  REMINDER_CATEGORY_TASK,
} from "../../../mobile/src/lib/reminder-notification-actions.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const require = createRequire(import.meta.url);
// Read as text: backend CI does not install mobile dependencies (expo/config-plugins).
const plugin = { SOURCE: readFileSync(path.join(root, "mobile/plugins/with-reminder-background-actions.js"), "utf8") };

describe("native reminder categories (written at every process start)", () => {
  it("the plugin is enabled in app.json", () => {
    const app = JSON.parse(readFileSync(path.join(root, "mobile/app.json"), "utf8"));
    assert.ok(app.expo.plugins.includes("./plugins/with-reminder-background-actions"));
  });

  it("registers exactly the JS buttons, all with opensAppToForeground = false", () => {
    const src = plugin.SOURCE;
    for (const category of [REMINDER_CATEGORY_TASK, REMINDER_CATEGORY_NOTE]) {
      const start = src.indexOf(`"${category}"`);
      assert.ok(start > 0, category);
      const end = src.indexOf("\n        ),", start);
      const block = src.slice(start, end);
      const native = [...block.matchAll(/background\("([a-z_]+)", "([^"]+)"\)/g)].map((m) => [m[1], m[2]]);
      const js = (REMINDER_CATEGORY_BUTTONS[category] ?? []).map((b) => {
        assert.equal(b.opensAppToForeground, false, b.identifier);
        return [b.identifier, b.buttonTitle];
      });
      assert.deepEqual(native, js, category);
    }
    assert.ok(src.includes("private fun background(identifier: String, title: String) = NotificationAction(identifier, title, false)"));
    for (const id of [REMINDER_ACTION_DONE, REMINDER_ACTION_SNOOZE_HOUR, REMINDER_ACTION_SNOOZE_TOMORROW]) {
      assert.ok(src.includes(`"${id}"`), id);
    }
  });

  it("writes through expo-notifications' own category store", () => {
    assert.match(plugin.SOURCE, /SharedPreferencesNotificationCategoriesStore\(context\.applicationContext\)/);
  });

  it("a headless reminder re-registers the categories before it is presented", () => {
    const handler = readFileSync(path.join(root, "mobile/src/lib/reminder-notification-handler.ts"), "utf8");
    const body = handler.slice(handler.indexOf("export async function presentHeadlessReminder"));
    const reg = body.indexOf("await registerReminderNotificationCategories()");
    const present = body.indexOf("scheduleNotificationAsync");
    assert.ok(reg > 0 && reg < present);
  });
});
