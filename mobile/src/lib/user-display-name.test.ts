import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  GENERIC_SIGNED_IN_NAME,
  resolveSignedInDisplayName,
  signedInEmailDetail,
} from "./user-display-name.ts";

describe("signed-in display name", () => {
  it("joins first_name and last_name and trims each part", () => {
    assert.equal(
      resolveSignedInDisplayName({
        email: "erezbabayan@gmail.com",
        user_metadata: {
          first_name: "  ארז  ",
          last_name: "  בביאן ",
          full_name: "Erez Babayan",
          name: "Erez",
        },
      }),
      "ארז בביאן",
    );
  });

  it("keeps a single present name part", () => {
    assert.equal(
      resolveSignedInDisplayName({
        user_metadata: { first_name: "ארז", last_name: "   " },
      }),
      "ארז",
    );
    assert.equal(
      resolveSignedInDisplayName({
        user_metadata: { last_name: "בביאן" },
      }),
      "בביאן",
    );
  });

  it("uses full_name, then name, when first and last are absent", () => {
    assert.equal(
      resolveSignedInDisplayName({
        email: "erezbabayan@gmail.com",
        user_metadata: { full_name: "  Erez Babayan  ", name: "Erez" },
      }),
      "Erez Babayan",
    );
    assert.equal(
      resolveSignedInDisplayName({
        user_metadata: { full_name: "   ", name: "  Erez Babayan  " },
      }),
      "Erez Babayan",
    );
  });

  it("uses the email when no name is stored", () => {
    assert.equal(
      resolveSignedInDisplayName({
        email: "  erezbabayan@gmail.com  ",
        user_metadata: { first_name: "  ", full_name: "", name: 12 },
      }),
      "erezbabayan@gmail.com",
    );
  });

  it("falls back to the generic Hebrew label", () => {
    assert.equal(resolveSignedInDisplayName(null), GENERIC_SIGNED_IN_NAME);
    assert.equal(resolveSignedInDisplayName(undefined), "משתמש");
    assert.equal(resolveSignedInDisplayName({ email: "   ", user_metadata: {} }), "משתמש");
    assert.equal(resolveSignedInDisplayName({ user_metadata: null }), "משתמש");
  });

  it("shows the email under the name only when both exist and differ", () => {
    assert.equal(signedInEmailDetail("ארז בביאן", " erezbabayan@gmail.com "), "erezbabayan@gmail.com");
    assert.equal(signedInEmailDetail("erezbabayan@gmail.com", "erezbabayan@gmail.com"), null);
    assert.equal(signedInEmailDetail("ארז בביאן", "   "), null);
    assert.equal(signedInEmailDetail("ארז בביאן", null), null);
  });
});
