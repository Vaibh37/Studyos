// Only for values owned by the cache that came from native Response.json.
// JSON trees have no cycles, aliases, accessors, typed arrays or mutable
// non-JSON primitives. Keep immutable strings instead of copying their bytes.
export function copyParsedJson(value, depth = 0) {
  if (value === null || typeof value !== "object") return value;
  if (depth === 24) return structuredClone(value);
  if (Array.isArray(value)) return value.map(item => copyParsedJson(item, depth + 1));
  // Spread creates own data properties, including a literal "__proto__".
  // Assign only properties already present on the copy.
  const result = { ...value };
  for (const key of Object.keys(result)) {
    const child = result[key];
    if (child !== null && typeof child === "object") result[key] = copyParsedJson(child, depth + 1);
  }
  return result;
}
