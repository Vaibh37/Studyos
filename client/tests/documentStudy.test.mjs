import test from "node:test";
import assert from "node:assert/strict";
import { buildDocumentNote, parseSourceLink, firstDocumentSource, pageNumber, pageText, searchPage, sourceLink, validDocumentId, MAX_CAPTURE, MAX_PASSAGES } from "../src/services/documentStudyCore.mjs";
const id="40".repeat(32);
test("source links are strictly internal and bound to the exact PDF hash and page",()=>{
  assert.deepEqual(parseSourceLink(sourceLink(id,17)),{sourceId:id,page:17});
  assert.equal(parseSourceLink("https://evil.invalid"+sourceLink(id,17)),null);
  assert.equal(parseSourceLink(sourceLink(id,17)+"&other=1"),null);
  assert.equal(parseSourceLink("/app/notes?source="+id+"&page=501"),null);
  assert.equal(validDocumentId("../secret"),false);
  assert.equal(pageNumber(-3,5),1);assert.equal(pageNumber(100,5),5);
});
test("actual extracted text, line breaks and phrase search are deterministic",()=>{
  const text=pageText({items:[{str:"tensor",hasEOL:false},{str:"operations",hasEOL:true},{str:"compute gradients",hasEOL:false}]});
  assert.equal(text,"tensor operations\ncompute gradients");
  const hit=searchPage(text,"OPERATIONS compute");
  assert.equal(hit.match,"operations compute");
  assert.equal(searchPage(text,"unrelated"),null);
  assert.equal(searchPage(text,""),null);
});
test("saved notes contain exact quoted passages and verifiable page citations, not generated answers",()=>{
  const file={id,name:"Intro.pdf",pages:5};
  const payload=buildDocumentNote(file,[{page:3,text:"Tensor operations."},{page:3,text:"Tensor operations."},{page:5,text:"Loss function."}],"My own reasoning.");
  assert.equal(payload.title,"Intro");
  assert.deepEqual(firstDocumentSource(payload.content),{sourceId:id,page:1});
  assert(payload.content.includes(sourceLink(id,3)));
  assert(payload.content.includes(sourceLink(id,5)));
  assert.equal(payload.content.split("### [Page 3]").length,2);
  assert.match(payload.content,/> Tensor operations/);
  assert.match(payload.content,/My own reasoning/);
});
test("source and quote markup is escaped so PDF contents cannot inject note links or HTML",()=>{
  const payload=buildDocumentNote({id,name:"x](https://evil.invalid).pdf",pages:3},[{page:1,text:"![x](https://evil.invalid) <img src=x>"}],"[click](https://evil.invalid)");
  assert(!payload.content.includes("![x]("));
  assert(!payload.content.includes("<img"));
  assert(payload.content.includes("\\[click\\]"));
  assert(payload.content.includes(sourceLink(id,1)));
});
test("bounds passages, quote size and output size",()=>{
  const rows=Array.from({length:MAX_PASSAGES+10},(_,i)=>({page:i%500+1,text:"x".repeat(MAX_CAPTURE+40)+i}));
  const result=buildDocumentNote({id,name:"Book.pdf",pages:500},rows,"");
  assert.equal((result.content.match(/### \[Page/g)||[]).length,MAX_PASSAGES);
  assert(result.content.length<200000);
  assert.throws(()=>buildDocumentNote({id,name:"Book.pdf",pages:500},[],"!".repeat(100001)),/too long/);
});

test("reader fits portrait and landscape pages, supports intentional zoom and bounds huge pages",async()=>{
  const {readerScale,readerTitle}=await import("../src/services/documentStudyCore.mjs");
  assert.equal(readerScale(600,800,1200,600),.75);
  assert.equal(readerScale(800,600,600,900),.75);
  assert.equal(readerScale(600,800,1200,600,"width"),2);
  assert.equal(readerScale(600,800,1200,600,"page",2),1.5);
  assert(readerScale(90000,90000,10000,10000,"width",3)*90000<=12000);
  assert.throws(()=>readerScale(0,800,1200,600),/Invalid/);
  assert.equal(readerTitle("ML reading fixture.pdf"),"ML reading fixture.pdf");
  assert.equal(readerTitle("minna-no-nihongo-grammar-and-vocabulary-n5_"+"a".repeat(32)+".pdf"),"minna no nihongo grammar and vocabulary n5");
});
test("scan-only page references save precise links without inventing a quotation",()=>{
  const payload=buildDocumentNote({id,name:"Scanned.pdf",pages:8},[{page:5,kind:"page",text:""},{page:5,kind:"page",text:""}],"My observation.");
  assert(payload.content.includes(sourceLink(id,5)));
  assert.equal(payload.content.match(/### \[Page 5\]/g).length,1);
  assert.match(payload.content,/Page reference \(no quoted text\)/);
  assert(!payload.content.includes("\n>"));
});

test("PDF search highlights the exact source text despite Unicode case expansion", () => {
  assert.deepEqual(searchPage("İstanbul gradient descent", "GRADIENT"), {
    before: "İstanbul ", match: "gradient", after: " descent",
  });
  assert.deepEqual(searchPage("İstanbul gradient descent", "İstanbul"), {
    before: "", match: "İstanbul", after: " gradient descent",
  });
  assert.deepEqual(searchPage("İstanbul C++ [tensor]", "C++ [tensor]"), {
    before: "İstanbul ", match: "C++ [tensor]", after: "",
  });
  assert.equal(searchPage("İstanbul tensor operations", "t.n"), null);
  assert.equal(searchPage("勉強 tensor   operations", "TENSOR operations").match, "tensor operations");
});

test("PDF text extraction bounds large pages and searches formula punctuation literally", async () => {
  const { pageText, searchPage, documentName } = await import("../src/services/documentStudyCore.mjs");
  assert.equal(pageText({items:[{str:"x".repeat(110000)}]}).length,100000);
  assert.equal(pageText({items:[{str:"a\u0000b"},{str:"c",hasEOL:true},{str:"d"}]}),"ab c\nd");
  assert.equal(searchPage("a+b (x)","a+b").match,"a+b");
  assert.equal(searchPage("aaab","a+b"),null);
  assert.equal(documentName("\u0000\u007f"),"Document.pdf");
});

test("abort a document database upgrade after a blocked open", async () => {
  const { listDocuments } = await import("../src/services/documentLibrary.js");
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  let aborted = 0, closed = 0, stores = 0;
  const request = { transaction: { abort() { aborted++; } }, result: { close() { closed++; }, createObjectStore() { stores++; return { createIndex() {} }; } } };
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: { open: () => request } });
  try {
    const pending = listDocuments("owner"); request.onblocked();
    await assert.rejects(pending, /Close other StudyOS tabs/);
    request.onupgradeneeded(); assert.equal(aborted, 1); assert.equal(stores, 0);
    request.onsuccess(); assert.equal(closed, 1);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "indexedDB", descriptor);
    else delete globalThis.indexedDB;
  }
});

test("reject invalid document scopes before touching IndexedDB", async () => {
  const { listDocuments, getDocumentFile } = await import("../src/services/documentLibrary.js");
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  let calls = 0;
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: { open() { calls++; throw Error("unexpected database open"); } } });
  try {
    await assert.rejects(listDocuments(""), /Invalid document scope/);
    await assert.rejects(listDocuments("x".repeat(181)), /Invalid document scope/);
    await assert.rejects(getDocumentFile("owner", ""), /Invalid document scope/);
    assert.equal(calls, 0);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "indexedDB", descriptor); else delete globalThis.indexedDB;
  }
});

test("find the next valid PDF source after an invalid source citation", async () => {
  const { firstDocumentSource } = await import("../src/services/documentStudyCore.mjs");
  const id = "a".repeat(64);
  assert.deepEqual(firstDocumentSource("[bad](/app/notes?source="+id+"&page=999) [good](/app/notes?source="+id+"&page=3)"), { sourceId:id, page:3 });
});

test("keep truncated PDF names well-formed at the length limit", async () => {
  const { documentName }=await import("../src/services/documentStudyCore.mjs");
  const name=documentName("a".repeat(179)+"🦊.pdf");
  assert.equal(name,"a".repeat(179)); assert.equal(name.isWellFormed(),true);
});

test("clamp document source links to a valid supported page", async () => {
  const { pageNumber, sourceLink }=await import("../src/services/documentStudyCore.mjs");
  const id="f".repeat(64);
  assert.equal(pageNumber(501),500); assert.equal(pageNumber(1.5),1); assert.equal(pageNumber(-10),1);
  assert.equal(sourceLink(id,501),"/app/notes?source="+id+"&page=500");
});

test("deduplicate repeated quotes on a single source page only", async () => {
  const { buildDocumentNote }=await import("../src/services/documentStudyCore.mjs");
  const doc={id:"f".repeat(64),name:"Book.pdf",pages:3};
  const note=buildDocumentNote(doc,[{page:1,text:"same"},{page:1,text:"same"},{page:2,text:"same"}],"");
  assert.equal(note.content.match(/> same/g).length,2);
});

test("strip control characters from extracted PDF names before display", async () => {
  const { documentName }=await import("../src/services/documentStudyCore.mjs");
  assert.equal(documentName("  Some\x00\x1fBook.pdf  "),"Some  Book.pdf");
  assert.equal(documentName("\x00\x1f"),"Document.pdf");
});

test("reject unsupported PDF source URL variants before resolving local files", async () => {
  const {parseSourceLink}=await import("../src/services/documentStudyCore.mjs");const id="f".repeat(64);
  for(const path of ["/app/notes?source="+id+"&page=01","/app/notes?source="+id+"&page=0","/app/notes?source="+id+"&page=1&extra=1","https://studyos37.space/app/notes?source="+id+"&page=1"])assert.equal(parseSourceLink(path),null);
});

test("bound PDF search snippets around a late literal match", async () => {
  const {searchPage}=await import("../src/services/documentStudyCore.mjs");
  const result=searchPage("x".repeat(120)+" MATCH "+"y".repeat(150),"match");
  assert.equal(result.match,"MATCH");assert(result.before.startsWith("…"));assert(result.after.endsWith("…"));
  assert(result.before.length<=56);assert(result.after.length<=91);
});
