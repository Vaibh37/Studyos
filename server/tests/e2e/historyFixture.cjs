// Test-only synthetic history. Called by the isolated server's parent IPC;
// never imported by the production entry point or reachable over HTTP.
const { getAuth } = require("firebase-admin/auth");
const mongoose = require("mongoose");
const Task = require("../../models/Task");
const Note = require("../../models/Note");
const Subject = require("../../models/Subject");
const StudySession = require("../../models/StudySession");
const Event = require("../../models/Event");
const sizes = {
  small: { tasks:12, subjects:2, notes:4, sessions:0, events:2 },
  medium: { tasks:1000, subjects:12, notes:250, sessions:1000, events:250 },
  large: { tasks:10000, subjects:50, notes:1000, sessions:10000, events:2000 }
};
async function seedHistory(userId, size, databaseName) {
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099" ||
      process.env.FIREBASE_PROJECT_ID !== "demo-studyos-e2e" ||
      !/^studyos_e2e_[a-f0-9]{32}_study$/.test(databaseName) ||
      mongoose.connection.name !== databaseName ||
      mongoose.connection.host !== "127.0.0.1" ||
      !Object.hasOwn(sizes,size)) throw Error("Not an isolated history fixture");
  const user = await getAuth().getUser(userId);
  if (!/^perf-[a-f0-9-]{36}@example\.invalid$/.test(user.email || "")) throw Error("Not a synthetic profile owner");
  const counts = sizes[size], now = Date.now();
  const models = [[Task,"tasks"],[Subject,"subjects"],[Note,"notes"],[StudySession,"sessions"],[Event,"events"]];
  for (const [Model] of models) {
    if (await Model.countDocuments({userId})) throw Error("Fixture owner not empty");
  }
  const timestamp = i => ({ createdAt:new Date(now-i*1000),updatedAt:new Date(now-i*1000),__v:0 });
  const subjects = Array.from({length:counts.subjects},(_,i)=>({
    _id:new mongoose.Types.ObjectId(),userId,name:"Synthetic subject "+i,code:"",description:"",
    color:"#6366f1",...timestamp(i)
  }));
  await Subject.collection.insertMany(subjects);
  const linked = i => i%5===0?{subjectId:null,subjectName:""}:
    {subjectId:subjects[i%subjects.length]._id,subjectName:subjects[i%subjects.length].name};
  async function insert(Model,count,make) {
    for (let start=0;start<count;start+=250) await Model.collection.insertMany(
      Array.from({length:Math.min(250,count-start)},(_,i)=>make(start+i)));
  }
  await insert(Task,counts.tasks,i=>{
    const completed=i%3===0, completion=completed?new Date(now-i*864000):null;
    return {userId,title:"Synthetic task "+i,priority:["medium","high","low"][i%3],
      ...linked(i),dueDate:i%5===0?null:new Date(now-(i%90+1)*86400000),
      dueTime:"",completed,completedAt:completion,firstCompletedAt:completion,
      scoredPriority:completed?"medium":null,...timestamp(i)};
  });
  await insert(Note,counts.notes,i=>({userId,title:"Synthetic note "+i,...linked(i),
    pinned:i%7===0,content:"Synthetic notes for a repeatable private-data fixture. ".repeat(85)+i,...timestamp(i)}));
  await insert(StudySession,counts.sessions,i=>({userId,...linked(i),
    plannedMinutes:25,durationSeconds:1500,verified:false,
    startedAt:new Date(now-i*3600000-1500000),endedAt:new Date(now-i*3600000),...timestamp(i)}));
  await insert(Event,counts.events,i=>({userId,title:"Synthetic event "+i,type:"study",
    date:new Date(now+(i%90+1)*86400000),...timestamp(i)}));
  for (const [Model,key] of models) {
    if (await Model.countDocuments({userId}) !== counts[key]) throw Error("Fixture count mismatch");
  }
  return counts;
}
module.exports = { seedHistory };
