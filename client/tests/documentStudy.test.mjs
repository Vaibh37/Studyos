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
