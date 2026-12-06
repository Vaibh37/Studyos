const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const Module = require("node:module");
const mongoose = require("mongoose");
const express = require("express");
const FlashcardDeck = require("../models/FlashcardDeck");
const { makeDeck, reviewCard } = require("../utils/flashcardCore.mjs");

test("compact review retains owner and revision isolation, reads and writes one card, and preserves full-deck compatibility", async () => {
  if (process.env.STUDYOS_TEST_MONGO_URI !== "mongodb://127.0.0.1:27017/studyos_security_ci") {
    throw Error("Refusing compact review test outside isolated CI MongoDB");
  }
  const uri = "mongodb://127.0.0.1:27017/studyos_flashcard_compact_review_ci";
  const originalLoad = Module._load;
  const alice = "compact-review-alice", bob = "compact-review-bob";
  Module._load = function(request,parent,isMain) {
    if(request === "../middleware/firebaseAuth" && parent?.filename?.endsWith("flashcardRoutes.js")) {
      return (req,res,next) => {
        const uid = req.headers.authorization?.replace(/^Bearer /,"");
        if (![alice,bob].includes(uid)) return res.status(401).json({message:"Authentication required"});
        req.user = {uid}; next();
      };
    }
    return originalLoad.call(this,request,parent,isMain);
  };
  let router;
  try { router = require("../routes/flashcardRoutes"); }
  finally { Module._load = originalLoad; }
  const app = express();
  app.use(express.json());
  app.use("/api/flashcards",router);
  const server = http.createServer(app);
  let opened = false;
  try {
    await mongoose.connect(uri,{monitorCommands:true});
    opened = true;
    await FlashcardDeck.init();
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const base = "http://127.0.0.1:" + server.address().port + "/api/flashcards";
    async function call(uid,path,method="GET",payload) {
      const response = await fetch(base + path,{
        method, headers:{Authorization:"Bearer "+uid,...(payload === undefined ? {} : {"Content-Type":"application/json"})},
        body:payload === undefined ? undefined : JSON.stringify(payload),
      });
      const text=await response.text();
      return {status:response.status,body:JSON.parse(text),bytes:Buffer.byteLength(text),cache:response.headers.get("cache-control")};
    }
    const seed = makeDeck({_id:"large",name:"Large private deck",language:"ja",cards:Array.from({length:500},(_,i)=>({
      id:"card-"+i, front:"Front "+i+" "+"あ".repeat(220), back:"Answer "+i+" "+"b".repeat(380),
      reading:"r".repeat(120), example:"e".repeat(400),
    }))});
    const {_id,createdAt,updatedAt,...values}=seed;
    await FlashcardDeck.create([{userId:alice,deckId:"large",...values},{userId:alice,deckId:"legacy",...values},{userId:bob,deckId:"large",...values}]);
    const path="/large?view=review";
    const review=(id,rating="good",revision=0)=>({action:"review",cardId:id,rating,revision});
    assert.equal((await call("guest",path,"PATCH",review("card-0"))).status,401);
    assert.equal((await call(bob,"/legacy?view=review","PATCH",review("card-0"))).status,404);
    assert.equal((await call(alice,path,"PATCH",review("missing"))).status,404);
    assert.equal((await call(alice,path,"PATCH",review({$ne:"card-0"}))).status,400);
    assert.equal((await call(alice,path,"PATCH",review("card-0","bogus"))).status,400);
    const before = await call(alice,"/large");
    // Observe the actual wire commands rather than just the HTTP projection.
    const commands=[], replies=[];
    const dbClient=mongoose.connection.getClient();
    const started=e=>{if(["find","findAndModify"].includes(e.commandName)) commands.push(e);};
    const succeeded=e=>{if(["find","findAndModify"].includes(e.commandName)) replies.push(e);};
    async function observe(operation) {
      commands.length = 0; replies.length = 0;
      dbClient.on("commandStarted",started);
      dbClient.on("commandSucceeded",succeeded);
      try { return await operation(); }
      finally { dbClient.off("commandStarted",started); dbClient.off("commandSucceeded",succeeded); }
    }
    const old = await observe(() => call(alice,"/legacy","PATCH",review("card-251")));
    assert.equal(old.status,200);
    assert.equal(old.body.cards.length,500);
    assert.equal(commands.length,2);
    assert.equal(replies.length,2);
    const legacyRead = commands.find(e => e.commandName === "find").command;
    const legacyWrite = commands.find(e => e.commandName === "findAndModify").command;
    assert.deepEqual(legacyRead.projection.cards, {$elemMatch:{id:{$eq:"card-251"}}});
    assert.equal(legacyWrite.query.userId,alice);
    assert.equal(legacyWrite.query.revision,0);
    assert.deepEqual(legacyWrite.query["cards.id"],{$eq:"card-251"});
    assert.equal(legacyWrite.update.$set["cards.$"].id,"card-251");
    assert(!Object.hasOwn(legacyWrite.update.$set,"cards"));
    assert.equal(replies.find(e=>e.commandName==="find").reply.cursor.firstBatch[0].cards.length,1);
    assert.equal(replies.find(e=>e.commandName==="findAndModify").reply.value.cards.length,500);
    assert.deepEqual(old.body.cards,before.body.cards.map((value,i)=>i===251
      ? reviewCard(value,"good",old.body.cards[i].lastReviewedAt) : value));
    // Legacy errors retain existence/revision precedence, while compact
    // malformed IDs still fail before querying.
    assert.equal((await call(bob,"/legacy","PATCH",review({$ne:"card-0"}))).status,404);
    assert.equal((await call(alice,"/legacy","PATCH",review({$ne:"card-0"}))).status,409);
    assert.equal((await call(alice,"/legacy","PATCH",review({$ne:"card-0"},"good",1))).status,400);
    const compact=await observe(()=>call(alice,path,"PATCH",review("card-251")));
    assert.equal(compact.status,200,JSON.stringify(compact.body));
    assert.equal(compact.cache,"no-store");
    assert.deepEqual(Object.keys(compact.body).sort(),["_id","card","revision","updatedAt","view"]);
    assert.equal(compact.body.view,"review");
    assert.equal(compact.body._id,"large");
    assert.equal(compact.body.revision,1);
    const card=compact.body.card;
    assert.deepEqual(card,reviewCard(before.body.cards[251],"good",card.lastReviewedAt));
    const full = await call(alice,"/large");
    assert.equal(full.body.revision,1);
    assert.equal(full.body.updatedAt,compact.body.updatedAt);
    assert.deepEqual(full.body.cards,before.body.cards.map((value,i)=>i===251?card:value));
    assert.deepEqual((await call(bob,"/large")).body.cards,before.body.cards);
    assert.equal((await call(alice,path,"PATCH",review("card-251","easy",0))).status,409);
    assert.equal((await call(alice,path,"PATCH",review("card-251","easy",1))).status,409);
    assert.equal(commands.length,2);
    assert.equal(replies.length,2);
    const read=commands.find(e=>e.commandName==="find").command;
    const write=commands.find(e=>e.commandName==="findAndModify").command;
    assert.equal(read.filter.userId,alice);
    assert.deepEqual(read.filter.deckId, {$eq:"large"});
    assert.deepEqual(read.projection.cards,{$elemMatch:{id:{$eq:"card-251"}}});
    assert.equal(write.query.userId,alice);
    assert.equal(write.query.revision,0);
    assert.deepEqual(write.query.deckId,{$eq:"large"});
    assert.deepEqual(write.query["cards.id"],{$eq:"card-251"});
    assert.equal(write.update.$set["cards.$"].id,"card-251");
    assert(!Object.hasOwn(write.update.$set,"cards"));
    const readReply=replies.find(e=>e.commandName==="find").reply.cursor.firstBatch[0];
    const writeReply=replies.find(e=>e.commandName==="findAndModify").reply.value;
    assert.equal(readReply.cards.length,1);
    assert.equal(writeReply.cards.length,1);
    console.info(`Full response ${old.bytes} -> compact ${compact.bytes} JSON bytes (500 cards)`);
    assert(compact.bytes < old.bytes/100,"Compact review must reduce response size by at least 99%");
    const concurrent=await Promise.all([call(alice,path,"PATCH",review("card-0","hard",1)),call(alice,path,"PATCH",review("card-1","easy",1))]);
    assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
    const final=await call(alice,"/large");
    assert.equal(final.body.revision,2);
    assert.equal(final.body.cards[0].reviews+final.body.cards[1].reviews,1);
    const rename=await observe(()=>call(alice,path,"PATCH",{action:"rename",name:"Renamed",revision:2}));
    assert.equal(rename.status,200);
    assert.equal(rename.body.cards.length,500);
    assert.equal(rename.body.name,"Renamed");
    assert.deepEqual(rename.body.cards,final.body.cards);
    assert.equal(rename.body.revision,3);
    assert.equal(commands.length,2);
    assert.deepEqual(commands.find(e=>e.commandName==="find").command.projection,{_id:0,revision:1});
    const renameWrite=commands.find(e=>e.commandName==="findAndModify").command;
    assert.equal(renameWrite.query.userId,alice);
    assert.equal(renameWrite.query.revision,2);
    assert.deepEqual(Object.keys(renameWrite.update.$set).sort(),["name","revision","updatedAt"]);
    assert.equal(replies.find(e=>e.commandName==="find").reply.cursor.firstBatch[0].cards,undefined);
    assert.equal(replies.find(e=>e.commandName==="findAndModify").reply.value.cards.length,500);
    // A stale delete must not erase newer edits/reviews, including another
    // account's deck with the same public identifier.
    const deletePath = (deck, overrides = {}) => "/" + deck._id + "?" + new URLSearchParams({
      expectedRevision: String(deck.revision), expectedCreatedAt: deck.createdAt, ...overrides,
    });
    assert.equal((await call(alice, deletePath(final.body), "DELETE")).status, 409);
    assert.deepEqual((await call(alice, "/large")).body, rename.body);
    assert.equal((await call(bob, deletePath(old.body), "DELETE")).status, 404);
    for (const query of ["expectedRevision=3", "expectedCreatedAt=" + encodeURIComponent(rename.body.createdAt),
      "expectedRevision=3&expectedRevision=3&expectedCreatedAt=" + encodeURIComponent(rename.body.createdAt)]) {
      assert.equal((await call(alice, "/large?" + query, "DELETE")).status, 400);
    }
    for (const invalid of ["-1", "3.0", "3e0", "9007199254740992", ""]) {
      assert.equal((await call(alice, deletePath(rename.body, { expectedRevision: invalid }), "DELETE")).status, 400);
    }
    assert.equal((await call(alice, deletePath(rename.body, { expectedCreatedAt: "not-a-date" }), "DELETE")).status, 400);
    assert.equal((await call(alice, deletePath(rename.body), "DELETE")).status, 200);
    assert.equal((await call(alice, deletePath(rename.body), "DELETE")).status, 404);
    assert.equal((await call(bob, "/large")).body.revision, 0);

    const input = { _id: "reusable", name: "Original" };
    const original = (await call(alice, "", "POST", input)).body;
    assert.equal((await call(alice, deletePath(original), "DELETE")).status, 200);
    // The same starter/migration identifier can be used again at revision zero.
    await new Promise(resolve => setTimeout(resolve, 10));
    const replacement = (await call(alice, "", "POST", { ...input, name: "Replacement" })).body;
    assert.equal(replacement.revision, original.revision);
    assert.notEqual(replacement.createdAt, original.createdAt);
    assert.equal((await call(alice, deletePath(original), "DELETE")).status, 409);
    assert.deepEqual((await call(alice, "/reusable")).body, replacement);

    // Both writes have the same baseline. Exactly one can commit.
    const [deletion, edit] = await Promise.all([
      call(alice, deletePath(replacement), "DELETE"),
      call(alice, "/reusable", "PATCH", { action: "rename", name: "Concurrent edit", revision: 0 }),
    ]);
    assert.equal([deletion, edit].filter(r => r.status === 200).length, 1);
    if (edit.status === 200) {
      assert.equal(deletion.status, 409);
      assert.equal((await call(alice, "/reusable")).body.name, "Concurrent edit");
    } else {
      assert([404, 409].includes(edit.status));
      assert.equal((await call(alice, "/reusable")).status, 404);
    }
    // Keep older clients and account-wide reset compatible.
    assert.equal((await call(alice, "/legacy", "DELETE")).status, 200);

  } finally {
    if(server.listening) await new Promise(resolve=>server.close(resolve));
    if(opened) { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); }
  }
});
