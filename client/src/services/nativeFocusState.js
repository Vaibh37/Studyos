// Only newer native control revisions can override the web timer. Never import
// another run or replace metadata used by the existing verified save flow.
export function mergeNativeFocus(saved, native) {
  if (saved?.savePending || !saved?.runId || saved.runId !== native?.runId ||
      !["paused", "running"].includes(native.status) ||
      !Number.isSafeInteger(native.revision) || native.revision <= (saved.nativeRevision || 0)) return saved;
  const planned = Number(saved.plannedMinutes) * 60;
  const remaining = Number(native.remainingSeconds);
  if (!Number.isFinite(planned) || !Number.isInteger(remaining) || remaining < 0 || remaining > planned ||
      (native.status === "running" && (!Number.isFinite(native.targetEndAt) || native.targetEndAt <= 0))) return saved;
  return { ...saved, status: native.status, remainingSeconds: remaining,
    targetEndAt: native.status === "running" ? native.targetEndAt : null, nativeRevision: native.revision };
}

export function importNativePersonal(native) {
  if(!native?.runId?.startsWith("personal-") || !native.awaitingImport || !["running","paused"].includes(native.status) ||
    !Number.isInteger(native.plannedMinutes)||native.plannedMinutes<1||native.plannedMinutes>120||!Number.isFinite(Date.parse(native.startedAt))||!Number.isSafeInteger(native.revision)||native.revision<1||!Number.isInteger(native.remainingSeconds)||native.remainingSeconds<0||native.remainingSeconds>native.plannedMinutes*60||(native.status==="running"&&(!Number.isFinite(native.targetEndAt)||native.targetEndAt<=0)))return null;
  return {version:2,runId:native.runId,status:native.status,plannedMinutes:native.plannedMinutes,remainingSeconds:native.remainingSeconds,
    targetEndAt:native.status==="running"?native.targetEndAt:null,startedAt:native.startedAt,nativeRevision:native.revision,activeSubjectName:"General Study"};
}
