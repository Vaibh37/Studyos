// The CI shards form a complete, disjoint partition of the original journeys.
export const CI_SHARDS = Object.freeze({
  "guest-ui-chaos": [
    "guest-ui",
    "chaos"
  ],
  "guest-study": [
    "guest-study-start",
    "guest-study-end"
  ],
  "documents-offline": [
    "guest-documents",
    "auth-extra"
  ],
  "authenticated-private": [
    "auth-private"
  ],
  "authenticated-focus": [
    "auth-focus"
  ],
  "authenticated-social": [
    "auth-social"
  ]
});
export const JOURNEY_GROUPS = Object.freeze(["guest-ui","guest-study-start","guest-documents","guest-study-end","auth-extra","auth-private","auth-focus","auth-social","chaos"]);
export function suitePlan(suite = "all") {
  if (suite === "all") return [...JOURNEY_GROUPS];
  if (suite === "guest-and-chaos") return JOURNEY_GROUPS.filter(group => group.startsWith("guest-") || group === "chaos");
  if (suite === "authenticated") return JOURNEY_GROUPS.filter(group => group.startsWith("auth-"));
  if (Object.hasOwn(CI_SHARDS,suite)) return [...CI_SHARDS[suite]];
  throw Error("Unknown isolated E2E suite: " + suite);
}
