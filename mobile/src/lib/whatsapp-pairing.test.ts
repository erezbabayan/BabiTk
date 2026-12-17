import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { formatPairingCode, greenConnectQuery, qrPanelMessage } from "./whatsapp-pairing.ts";

describe("whatsapp pairing query", () => {
  it("formats an 8-character code", () => {
    assert.equal(formatPairingCode("k329h62m"), "K329 H62M");
  });

  it("keeps phone-code polls off the QR endpoint", () => {
    assert.deepEqual(greenConnectQuery("phone", null), { includeQr: false, mode: "phone" });
    assert.deepEqual(greenConnectQuery("qr", "K329H62M"), { includeQr: false, mode: "phone" });
    assert.deepEqual(greenConnectQuery("qr", null), { includeQr: true, mode: "qr" });
  });

  it("explains a missing QR instead of spinning forever", () => {
    assert.equal(qrPanelMessage({ configured: true, qrBase64: null }), "מכין QR…");
    assert.equal(
      qrPanelMessage({
        configured: true,
        needsRestart: true,
        hint: "החיבור עולה כרגע, ולכן אי אפשר ליצור QR או קוד. לחצו «אתחל חיבור» והמתינו שיסיים לעלות.",
      }),
      "החיבור עולה כרגע, ולכן אי אפשר ליצור QR או קוד. לחצו «אתחל חיבור» והמתינו שיסיים לעלות.",
    );
    assert.match(qrPanelMessage(null), /הגדרה החד-פעמית/);
  });
});
