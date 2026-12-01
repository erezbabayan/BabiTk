// Pure orchestration for redrawing every placed widget (no React Native imports,
// so it runs under node --test).
//
// Why not requestWidgetUpdate(): in react-native-android-widget 0.26 it does
// `widgetsInfo.forEach(async ...)` without awaiting, so it resolves before any
// widget is rendered or drawn. Inside a background task (the silent
// widget_refresh push, the periodic update) the task then finishes and Android
// can stop the JS runtime before the draw happens: the data was fetched but the
// home screen never changed. Here every widget is rendered and drawn in turn,
// and a final round-trip to the same native module makes sure the queued draw
// calls ran before we return.

export interface WidgetDrawDeps<Info extends { widgetId: number }> {
  listWidgets(): Promise<Info[]>;
  /** Render + draw one widget; resolves after the native draw call is dispatched. */
  drawOne(info: Info): Promise<void>;
}

export async function redrawAllWidgets<Info extends { widgetId: number }>(
  deps: WidgetDrawDeps<Info>,
): Promise<number> {
  const widgets = await deps.listWidgets();
  let drawn = 0;
  for (const info of widgets) {
    try {
      await deps.drawOne(info);
      drawn += 1;
    } catch {
      // One broken widget must not stop the others.
    }
  }
  if (widgets.length > 0) {
    // Barrier: native module calls run in order, so once this resolves the
    // earlier drawWidgetById calls have been executed.
    await deps.listWidgets().catch(() => undefined);
  }
  return drawn;
}
