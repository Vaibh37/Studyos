const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const mongoose = require("mongoose");
const express = require("express");
const Task = require("../models/Task");
const Subject = require("../models/Subject");
const { parseExamBatch } = require("../utils/examPlan");

const meta = { planId:"test-plan-123456789", name:"Algorithms", examDate:"2028-03-05", dailyMinutes:60, topic:0 };
const batch = { items: [
  { title:"Study: Graphs · 50m", dueDate:"2028-03-01", examPlan:{...meta, item:0,kind:"learn",minutes:50} },
  { title:"Recall: Graphs · 10m", dueDate:"2028-03-02", examPlan:{...meta,item:1,kind:"review",minutes:10} },
] };
test("rejects invalid metadata, duplicate keys, dates and workload", () => {
  assert.equal(parseExamBatch(batch).length,2);
  const bad = fn => { const b = structuredClone(batch); fn(b); assert.equal(parseExamBatch(b),null); };
  bad(b=>b.items[0].examPlan.planId={$ne:null});
  bad(b=>b.items[1].examPlan.item=0);
  bad(b=>b.items[0].dueDate="2028-02-30");
  bad(b=>b.items[1].dueDate="2028-03-05");
  bad(b=>b.items[1].dueDate="2028-02-28");
  bad(b=>b.items[0].examPlan.minutes=61);
  bad(b=>b.items[0].examPlan.name="different");
});
test("owner-scoped plan writes are retry-safe; recovery cannot overwrite completed or stale tasks", async () => {
  if (process.env.STUDYOS_TEST_MONGO_URI !== "mongodb://127.0.0.1:27017/studyos_security_ci")
    throw Error("Isolated MongoDB required");
  const original = Module._load;
  Module._load = function (request,parent,isMain) {
    if (parent?.filename.endsWith("taskRoutes.js") && request === "../middleware/firebaseAuth")
      return (req,res,next) => {
        if (!["alice","bob"].includes(req.headers.authorization)) return res.status(401).json({});
        req.user={uid:req.headers.authorization};next();
      };
    return original.call(this,request,parent,isMain);
  };
  let router;
  try { router=require("../routes/taskRoutes"); } finally { Module._load=original; }
  const app=express();app.use(express.json());app.use("/api/tasks",router);
  let server;
  try {
    await mongoose.connect("mongodb://127.0.0.1:27017/studyos_exam_plan_ci");
    const subject=await Subject.create({userId:"alice",name:"Algorithms"});
    server=app.listen(0,"127.0.0.1");await new Promise(r=>server.once("listening",r));
    const call=async(uid,path="",method="GET",body)=>{
      const r=await fetch("http://127.0.0.1:"+server.address().port+"/api/tasks"+path,{
        method,headers:{Authorization:uid,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
      return {status:r.status,body:await r.json()};
    };
    const payload={...batch,subjectId:String(subject._id)};
    assert.equal((await call("guest","/exam-plan","POST",payload)).status,401);
    assert.equal((await call("bob","/exam-plan","POST",payload)).status,404);
    assert.equal((await call("alice","/exam-plan","POST",{...batch,subjectId:{$ne:null}})).status,400);
    const created=await call("alice","/exam-plan","POST",payload);
    assert.equal(created.status,201,JSON.stringify(created.body));
    assert.equal(created.body.tasks.length,2);
    const learn=created.body.tasks.find(r=>r.examPlan.kind==="learn");
    const review=created.body.tasks.find(r=>r.examPlan.kind==="review");
    assert.equal(learn.__v,0);assert.equal(learn.completed,false);
    const version=learn.__v, updatedAt=learn.updatedAt;
    assert.equal((await call("alice","/exam-plan","POST",payload)).status,201);
    assert.equal(await Task.countDocuments({userId:"alice"}),2);
    const again=(await call("alice")).body.find(r=>r._id===learn._id);
    assert.equal(again.updatedAt,updatedAt);
    assert.equal((await call("bob")).body.length,0);
    const url="/exam-plan/"+meta.planId;
    const changes=[{id:learn._id,version,updatedAt,dueDate:"2028-03-03"}];
    assert.equal((await call("bob",url,"PATCH",{changes})).status,409);
    assert.equal((await call("alice",url,"PATCH",{changes})).status,200);
    assert.equal((await call("alice",url,"PATCH",{changes})).status,409);
    const completed=await call("alice","/"+review._id,"PATCH",{completed:true});
    assert.equal(completed.status,200);
    assert.equal((await call("alice",url,"PATCH",{changes:[{id:review._id,version:completed.body.__v,updatedAt:completed.body.updatedAt,dueDate:"2028-03-04"}]})).status,409);
    assert.equal((await call("alice","/exam-plan","POST",payload)).status,429);
    assert.equal((await call("alice")).body.find(r=>r._id===review._id).completed,true);
    const migrated=await call("alice","","POST",{title:"Legacy migration",dueDate:"2028-03-01",examPlan:{...meta,planId:"migrated-exam-1234",item:0,kind:"learn",minutes:40}});
    assert.equal(migrated.status,201);
    assert.equal(migrated.body.examPlan.planId,"migrated-exam-1234");
    const old=await call("alice","","POST",{title:"Ordinary task"});
    assert.equal(old.status,201);assert.equal(old.body.examPlan,undefined);
  } finally {
    if(server)await new Promise(r=>server.close(r));
    if(mongoose.connection.readyState===1)await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test("derive retry-safe exam task IDs from owner plan and item", async () => {
  const { examTaskId } = require("../utils/examPlan");
  const id = examTaskId("owner-a", "exam-plan-0000001", 0);
  assert.equal(examTaskId("owner-a", "exam-plan-0000001", 0), id);
  assert.notEqual(examTaskId("owner-b", "exam-plan-0000001", 0), id);
  assert.notEqual(examTaskId("owner-a", "exam-plan-0000002", 0), id);
  assert.notEqual(examTaskId("owner-a", "exam-plan-0000001", 1), id);
});
