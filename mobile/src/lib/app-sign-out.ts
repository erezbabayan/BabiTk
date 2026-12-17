/**
 * Leaves the app session. Native Google sign-out is attempted first and can
 * never block Supabase or the local demo session (web, iOS, Expo Go, or a
 * missing Play Services install all fail closed here).
 */
export async function runAppSignOut(actions: {
  clearCaches: () => Promise<void>;
  signOutGoogle: () => Promise<void>;
  supabaseConfigured: boolean;
  exitDemo: () => Promise<void>;
  supabaseSignOut: () => Promise<void>;
}): Promise<"demo" | "cloud"> {
  await actions.clearCaches();
  try {
    await actions.signOutGoogle();
  } catch {
    // The cached Google account is best-effort. The app session still ends.
  }

  if (!actions.supabaseConfigured) {
    await actions.exitDemo();
    return "demo";
  }

  await actions.supabaseSignOut();
  return "cloud";
}
