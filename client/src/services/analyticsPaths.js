// Public route allowlist, shared by the route gate and the event filter.
// Keep this module independent of analytics preferences and SDK loading.
export const allowedAnalyticsPaths = new Set(["/", "/privacy", "/terms", "/contact"]);
