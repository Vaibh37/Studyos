// In-memory only. Like cloud note drafts, exam snapshots/answers never go to
// browser persistent storage. Actual Firebase user object (or guest sentinel)
// is required for every access, and identity changes clear the attempt.
export function createExamMemory(onChange = () => {}) {
  let owner = null, attempt = null, epoch = 0;
  const allowed = scope => Boolean(scope) && scope === owner;
  return {
    activate(scope) {
      if (scope !== owner) { owner = scope; attempt = null; epoch++; onChange(null); }
    },
    key(scope) { return allowed(scope) ? epoch : null; },
    read(scope) { return allowed(scope) ? attempt : null; },
    write(scope, value) {
      if (!allowed(scope)) return false;
      attempt = value;
      onChange(value);
      return true;
    },
    clear(scope) {
      if (allowed(scope)) { attempt = null; onChange(null); }
    },
  };
}

const warn = event => { event.preventDefault(); event.returnValue = ""; };
export const examMemory = createExamMemory(attempt => {
  if (typeof window === "undefined") return;
  if (attempt?.phase === "taking" || attempt?.phase === "grading") window.addEventListener("beforeunload", warn);
  else window.removeEventListener("beforeunload", warn);
});
