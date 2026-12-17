import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { runAppSignOut } from "./app-sign-out.ts";

describe("app sign-out", () => {
  it("clears the native Google session before the Supabase session", async () => {
    const steps: string[] = [];
    const mode = await runAppSignOut({
      clearCaches: async () => {
        steps.push("caches");
      },
      signOutGoogle: async () => {
        steps.push("google");
      },
      supabaseConfigured: true,
      exitDemo: async () => {
        steps.push("demo");
      },
      supabaseSignOut: async () => {
        steps.push("supabase");
      },
    });

    assert.equal(mode, "cloud");
    assert.deepEqual(steps, ["caches", "google", "supabase"]);
  });

  it("still signs out of Supabase when native Google sign-out throws", async () => {
    const steps: string[] = [];
    const mode = await runAppSignOut({
      clearCaches: async () => {
        steps.push("caches");
      },
      signOutGoogle: async () => {
        steps.push("google");
        throw new Error("Play Services unavailable");
      },
      supabaseConfigured: true,
      exitDemo: async () => {
        steps.push("demo");
      },
      supabaseSignOut: async () => {
        steps.push("supabase");
      },
    });

    assert.equal(mode, "cloud");
    assert.deepEqual(steps, ["caches", "google", "supabase"]);
  });

  it("still leaves the demo session when native Google sign-out throws", async () => {
    let supabaseCalled = false;
    const mode = await runAppSignOut({
      clearCaches: async () => {},
      signOutGoogle: () => Promise.reject(new Error("RNGoogleSignin could not be found")),
      supabaseConfigured: false,
      exitDemo: async () => {},
      supabaseSignOut: async () => {
        supabaseCalled = true;
      },
    });

    assert.equal(mode, "demo");
    assert.equal(supabaseCalled, false);
  });
});
