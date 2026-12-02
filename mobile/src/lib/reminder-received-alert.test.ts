import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  parseReceivedNotificationData,
  reminderAlertFromReceivedNotification,
} from "./reminder-received-alert.ts";

const ITEM = "fc6d05ff-5749-44e8-92db-2328b4eccc55";

describe("reminderAlertFromReceivedNotification", () => {
  it("ignores a widget_refresh with parsed data", () => {
    const alert = reminderAlertFromReceivedNotification(
      { data: { source: "server_push", kind: "widget_refresh" } },
      "id-1",
    );
    assert.equal(alert, null);
  });

  it("ignores a widget_refresh that only has dataString (raw Android bundle)", () => {
    const payload = JSON.stringify({ source: "server_push", kind: "widget_refresh" });
    assert.equal(
      reminderAlertFromReceivedNotification({ dataString: payload }, "id-2"),
      null,
    );
    assert.equal(
      reminderAlertFromReceivedNotification({ data: { dataString: payload } }, "id-3"),
      null,
    );
    assert.deepEqual(parseReceivedNotificationData({ dataString: payload }), {
      source: "server_push",
      kind: "widget_refresh",
    });
  });

  it("ignores an empty notification (no title, body, or item id)", () => {
    assert.equal(reminderAlertFromReceivedNotification({}, "empty"), null);
    assert.equal(
      reminderAlertFromReceivedNotification({ title: null, body: null, data: {} }, "empty2"),
      null,
    );
    assert.equal(
      reminderAlertFromReceivedNotification({ title: "  ", body: "" }, "blank"),
      null,
    );
  });

  it("ignores a raw headless item_reminder (no title/body; the task presents it locally)", () => {
    const data = {
      source: "server_push",
      kind: "item_reminder",
      itemId: ITEM,
      fireAt: "2026-12-01T22:00:00+02:00",
      reminderTitle: "להכין שבצ\"ק",
      reminderBody: "הגיע מועד המשימה",
    };
    assert.equal(reminderAlertFromReceivedNotification({ data }, "headless"), null);
    assert.equal(
      reminderAlertFromReceivedNotification({ dataString: JSON.stringify(data) }, "headless-ds"),
      null,
    );
  });

  it("ignores the «בוצע» failure notice so it does not open the in-app dialog", () => {
    assert.equal(
      reminderAlertFromReceivedNotification(
        {
          title: "לא הצלחנו לסמן כבוצע",
          body: "לחץ לפתיחה",
          data: { source: "reminder_done_fallback", itemId: ITEM },
        },
        "fallback",
      ),
      null,
    );
  });

  it("ignores the in-app echo of a dialog the app already showed", () => {
    assert.equal(
      reminderAlertFromReceivedNotification(
        {
          title: "להכין שבצ\"ק",
          body: "הגיע מועד המשימה",
          data: { source: "in_app_echo", notificationId: "n1", itemId: ITEM },
        },
        "echo",
      ),
      null,
    );
  });

  it("accepts a real reminder with title, body and itemId (snooze buttons stay available)", () => {
    const alert = reminderAlertFromReceivedNotification(
      {
        title: "להכין שבצ\"ק מילואים",
        body: "הגיע מועד המשימה · 02/12/2026 10:00",
        data: { source: "server_push", itemId: ITEM, fireAt: "2026-12-02T08:00:00.000Z" },
      },
      "presented",
    );
    assert.deepEqual(alert, {
      _id: "local-presented",
      title: "להכין שבצ\"ק מילואים",
      body: "הגיע מועד המשימה · 02/12/2026 10:00",
      itemId: ITEM,
      skipOsEcho: true,
    });
  });

  it("reads itemId from dataString only, so a real reminder still gets snooze buttons", () => {
    const alert = reminderAlertFromReceivedNotification(
      {
        title: "לדבר עם ליאור",
        body: "הגיע מועד המשימה",
        dataString: JSON.stringify({
          source: "server_push",
          itemId: ITEM,
          fireAt: "2026-12-02T08:00:00.000Z",
        }),
      },
      "ds-only",
    );
    assert.equal(alert?.itemId, ITEM);
    assert.equal(alert?.title, "לדבר עם ליאור");
    assert.equal(alert?.skipOsEcho, true);
  });
});
