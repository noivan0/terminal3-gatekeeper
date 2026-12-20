try {
  await import("./live-demo.mjs");
} catch (e) {
  console.error("LIVE_ERROR", e?.name, String(e?.message ?? e).slice(0, 500));
  if (e?.code) console.error("LIVE_ERROR_CODE", e.code);
  process.exit(1);
}
