// Pure, bounded account-vault and reconciliation logic.
export const OFFLINE_PATHS = ["/api/notes", "/api/tasks", "/api/subjects", "/api/events", "/api/study-sessions"];
export const NOTE_PATH = "/api/notes", SUMMARY_PATH = "/api/notes?view=summary";
export const MAX_BYTES = 16 * 1024 * 1024;
export const MAX_PENDING = 48;
const idOf = value => String(value?._id || "");
const subjectIdOf = value => String(typeof value === "object" && value ? value._id || "" : value || "");
export function fieldsOf(note) {
  return { title: String(note?.title || "").trim() || "Untitled Note", content: String(note?.content || ""), subjectId: subjectIdOf(note?.subjectId) || null, pinned: Boolean(note?.pinned) };
}
export const sameFields = (a,b) => {
  const x=fieldsOf(a), y=fieldsOf(b);
  return x.title===y.title && x.content===y.content && x.subjectId===y.subjectId && x.pinned===y.pinned;
};
export function limitVault(vault) {
  if (Object.keys(vault.pending).length > MAX_PENDING || new TextEncoder().encode(JSON.stringify(vault)).length > MAX_BYTES)
    throw Error("Offline workspace is full. Sync or free space before saving more.");
  return vault;
}
export function noteRows(vault) {
  const pending = Object.values(vault.pending);
  const hidden = new Set(pending.map(p=>p.id));
  return [...pending.map(p=>({...p.local, _offlinePending: true, _offlineConflict: p.state === "conflict"})),
    ...(vault.lists[NOTE_PATH]?.rows || []).filter(row=>!hidden.has(idOf(row)))];
}
export function viewList(vault, path) {
  if (path === NOTE_PATH || path === SUMMARY_PATH) {
    if (!vault.lists[NOTE_PATH]) throw Error("Notes have not been downloaded for offline use.");
    const rows=noteRows(vault);
    return path===NOTE_PATH?rows:rows.map(({_id,subjectId,subjectName,pinned,createdAt,updatedAt})=>({_id,subjectId,subjectName,pinned,createdAt,updatedAt}));
  }
  if (!vault.lists[path]) throw Error("This data has not been downloaded for offline use.");
  return vault.lists[path].rows;
}
export function queueNote(vault, original, payload, { now, newId, nonce } = {}) {
  const fields=fieldsOf(payload);
  if (fields.title.length>160 || fields.content.length>200_000) throw Error("Note exceeds the supported length.");
  const id=original? idOf(original):newId;
  if (!id) throw Error("No note selected.");
  const previous=vault.pending[id];
  const saved=(vault.lists[NOTE_PATH]?.rows || []).find(row=>idOf(row)===id);
  // If another tab edited the note, or a prior sync completed during editing,
  // accept only an identical local basis; never silently overwrite it.
  const current=previous?.local || saved;
  if (original && (!current || !sameFields(current, original) ||
      (!previous && !original._offlinePending && (current.__v??0)!==(original.__v??0)))) {
    throw Object.assign(Error("This note changed on another device. Refresh before editing."),{status:409});
  }
  if (!original && (!newId || !nonce || saved || previous)) throw Error("Couldn't reserve a new note.");
  const local={...(current||{}),...fields,_id:id,subjectName:(vault.lists["/api/subjects"]?.rows||[]).find(s=>idOf(s)===fields.subjectId)?.name||"",
    createdAt:current?.createdAt||now,updatedAt:now,__v:current?.__v??0};
  vault.pending[id]={id,kind:previous?.kind||(original?"update":"create"),nonce:previous?.nonce||nonce||null,
    baseRevision:previous?.baseRevision??(saved?.__v??0),state:previous?.state||"pending",attempted:Boolean(previous?.attempted),local};
  return { ...local, _offlinePending:true, _offlineConflict:previous?.state==="conflict" };
}
export function commitNote(vault, id, saved, now) {
  if (idOf(saved)!==id) throw Error("Offline sync response could not be verified.");
  const rows=vault.lists[NOTE_PATH]?.rows||[];
  vault.lists[NOTE_PATH]={at:now,rows:[saved,...rows.filter(n=>idOf(n)!==id)]};
  delete vault.pending[id];
}
export function markConflict(vault,id,remote,now) {
  if(vault.pending[id]) vault.pending[id].state="conflict";
  const rows=(vault.lists[NOTE_PATH]?.rows||[]).filter(n=>idOf(n)!==id);
  vault.lists[NOTE_PATH]={at:now,rows:remote?[remote,...rows]:rows};
}
export function reconcileNote(item, remote) {
  if (remote && sameFields(item.local,remote)) return "committed";
  if (item.kind==="create") return remote || item.attempted ? "conflict" : "create";
  if (!remote || (remote.__v??0)!==item.baseRevision) return "conflict";
  return "update";
}
