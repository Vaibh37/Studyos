// Bounded, deterministic document reading helpers. No AI-generated source text.
export const MAX_PDF_BYTES = 25 * 1024 * 1024;
export const MAX_PDF_PAGES = 500;
export const MAX_CAPTURE = 3000;
export const MAX_PASSAGES = 40;
export const MAX_NOTE = 200_000;
export const validDocumentId = id => typeof id === "string" && /^[a-f0-9]{64}$/.test(id);
export function pageNumber(value, total = MAX_PDF_PAGES) {
  const n = Number(value);
  return Number.isSafeInteger(n) ? Math.min(total, Math.max(1,n)) : 1;
}
export function documentName(name) {
  return String(name || "Document.pdf").replace(/[\u0000-\u001f\u007f-\u009f]/g," ").trim().slice(0,180).replace(/[\uD800-\uDBFF]$/, "") || "Document.pdf";
}
// Layout in CSS pixels; page area is already net of the reader's padding.
export function readerScale(naturalWidth, naturalHeight, availableWidth, availableHeight, fit = "page", zoom = 1) {
  if (![naturalWidth,naturalHeight,availableWidth,availableHeight,zoom].every(n=>Number.isFinite(n)&&n>0)) throw Error("Invalid PDF page dimensions");
  const widthScale=availableWidth/naturalWidth;
  const fitScale=fit==="width"?widthScale:Math.min(widthScale,availableHeight/naturalHeight);
  return Math.min(fitScale*zoom,5,12000/naturalWidth,12000/naturalHeight);
}
export function readerTitle(name) {
  const original=documentName(name);
  if(original.length<=64)return original;
  const clean=original.replace(/[_-][a-f0-9]{20,64}(?=\.pdf$)/i,"").replace(/\.pdf$/i,"").replace(/[-_]+/g," ").trim();
  return clean||original;
}
export const sourceLink = (id,page) => {
  if (!validDocumentId(id)) throw Error("Invalid document source");
  return "/app/notes?source="+id+"&page="+pageNumber(page);
};
export function pageText(content) {
  let result="", previous;
  for (const item of content?.items || []) {
    if (typeof item.str !== "string") continue;
    const s=item.str.replace(/\u0000/g,"");
    if (previous && !previous.hasEOL && !/\s$/.test(result) && !/^\s/.test(s)) result+=" ";
    result+=s+(item.hasEOL?"\n":"");
    previous=item;
    if (result.length >= 100_000) return result.slice(0,100_000);
  }
  return result.trim();
}
export function searchPage(text,query) {
  const flat=String(text||"").replace(/\s+/g," ").trim();
  const q=String(query||"").replace(/\s+/g," ").trim();
  if (q.length<2 || q.length>120) return null;
  // Match directly in the original text: case conversions can expand a
  // character (e.g. İ → i + combining dot) and shift every later offset.
  // Escape regex metacharacters so even code/formulas remain literal queries.
  const hit=new RegExp(q.replace(/[.*+?^$\{\}()|[\]\\]/g,"\\$&"),"iu").exec(flat);
  if(!hit)return null;
  const index=hit.index, matchEnd=index+hit[0].length;
  const start=Math.max(0,index-55), end=Math.min(flat.length,matchEnd+90);
  return {before:(start?"…":"")+flat.slice(start,index),match:hit[0],after:flat.slice(matchEnd,end)+(end<flat.length?"…":"")};
}
// Treat PDF text and file names as literal content inside Markdown. Never
// interpret PDF URLs or markup as active links/images/HTML in a saved note.
export function escapeMarkdown(value) {
  return String(value||"").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/[\\`*_{}\[\]()#+\-.!|~:/]/g,"\\$&");
}
export function buildDocumentNote(document,passages,annotation) {
  const source=documentName(document.name);
  const title=source.replace(/\.pdf$/i,"").trim().slice(0,155)||"Reading notes";
  const pieces=["Source: ["+escapeMarkdown(source)+"]("+sourceLink(document.id,1)+")"];
  const seen=new Set();
  for(const item of passages.slice(0,MAX_PASSAGES)) {
    const quote=String(item.text||"").trim().slice(0,MAX_CAPTURE);
    const page=pageNumber(item.page,document.pages);
    const pageOnly=item.kind==="page";
    const key=page+"\n"+(pageOnly?"page-reference":"quote:"+quote);
    if((!pageOnly&&!quote)||seen.has(key))continue;
    seen.add(key);
    pieces.push("### [Page "+page+"]("+sourceLink(document.id,page)+")\n\n"+(pageOnly?"Page reference (no quoted text).":escapeMarkdown(quote).split(/\r?\n/).map(line=>"> "+line).join("\n")));
  }
  const notes=String(annotation||"").trim();
  if(notes)pieces.push("### My notes\n\n"+escapeMarkdown(notes));
  const content=pieces.join("\n\n");
  if(content.length>MAX_NOTE)throw Error("This reading note is too long. Save fewer passages at a time.");
  return {title,content};
}
export function parseSourceLink(value) {
  const match=String(value||"").match(/^\/app\/notes\?source=([a-f0-9]{64})&page=([1-9][0-9]{0,2})$/);
  if(!match||Number(match[2])>MAX_PDF_PAGES)return null;
  return {sourceId:match[1],page:Number(match[2])};
}
export function firstDocumentSource(markdown) {
  for (const match of String(markdown||"").matchAll(/\]\((\/app\/notes\?source=[a-f0-9]{64}&page=[1-9][0-9]{0,2})\)/g)) {
    const source = parseSourceLink(match[1]);
    if (source) return source;
  }
  return null;
}
