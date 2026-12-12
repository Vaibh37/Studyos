"use strict";
const {flashcardLibraryPipeline}=require("../utils/flashcardLibrarySummary");
const {parseExamBatch}=require("../utils/examPlan");
const {makeDeck}=require("../utils/flashcardCore.mjs");
const maxTime=5000;
const select={
  task:"_id title subjectId subjectName priority dueDate dueTime completed completedAt examPlan updatedAt __v",
  subject:"_id name code description color updatedAt __v",
  note:"_id title subjectId subjectName pinned updatedAt __v",
  event:"_id title date type updatedAt __v",
  session:"_id subjectId subjectName plannedMinutes durationSeconds verified startedAt endedAt"
};
const output=(status,data={})=>({status,data});
const missing=()=>output(404);
const pick=(r,fields)=>Object.fromEntries(fields.split(" ").filter(k=>r?.[k]!==undefined).map(k=>[k,r[k]]));
const shape=(r,fields)=>{const v=pick(r,fields);if(fields.split(" ").includes("__v")){v.revision=v.__v??0;delete v.__v;}return v;};
const dates=(from,to)=>({...(from?{$gte:new Date(from+"T00:00:00Z")}:{}),...(to?{$lt:new Date(Date.parse(to+"T00:00:00Z")+86400000)}:{})});
async function pageQuery(model,filter,fields,sort,a){
  const limit=a.limit??20,offset=a.offset??0;
  const rows=await model.find(filter).select(fields).sort(sort).skip(offset).limit(limit+1).maxTimeMS(maxTime).lean();
  return output(200,{items:rows.slice(0,limit).map(r=>shape(r,fields)),nextOffset:rows.length>limit?offset+limit:null});
}
async function invoke(handler,uid,body={},params={},query={},mcpSession){
  // This adapter calls explicitly exported domain handlers in-process, not
  // arbitrary HTTP routes. The runner must verify owner and scope first.
  let status=200,result,responded=false;
  const response={status(code){status=code;return this;},json(value){if(responded)throw Error("Duplicate response");responded=true;result=value;return this;},set(){return this;}};
  await handler({user:{uid},body,params,query,mcpSession},response);
  if(!responded)throw Error("Handler did not return JSON");
  return {status,result};
}
function createAccountData({models,handlers}){
  const {Task,Subject,Note,Event,FlashcardDeck,StudySession,VisitStreak}=models;
  async function read(name,a,uid){
    const own={userId:uid};
    switch(name){
      case "get_workspace_overview":{
        const count=(m,filter=own)=>m.countDocuments(filter).maxTimeMS(maxTime);
        const [tasks,pendingTasks,subjects,notes,events,decks,sessions]=await Promise.all([count(Task),count(Task,{...own,completed:{$ne:true}}),count(Subject),count(Note),count(Event),count(FlashcardDeck),count(StudySession)]);
        return output(200,{tasks,pendingTasks,subjects,notes,events,decks,sessions});
      }
      case "list_tasks":{
        const filter={...own};
        for(const k of ["completed","priority","subjectId"])if(a[k]!==undefined)filter[k]=a[k];
        return pageQuery(Task,filter,select.task,{completed:1,dueDate:1,createdAt:-1,_id:1},a);
      }
      case "get_task":{
        const r=await Task.findOne({...own,_id:a.id}).select(select.task).maxTimeMS(maxTime).lean();
        return r?output(200,shape(r,select.task)):missing();
      }
      case "list_subjects":return pageQuery(Subject,own,select.subject,{createdAt:-1,_id:1},a);
      case "list_notes":{
        const filter={...own};
        for(const k of ["subjectId","pinned"])if(a[k]!==undefined)filter[k]=a[k];
        return pageQuery(Note,filter,select.note,{pinned:-1,updatedAt:-1,_id:1},a);
      }
      case "get_note":{
        const r=await Note.findOne({...own,_id:a.id}).select(select.note+" content").maxTimeMS(maxTime).lean();
        if(!r)return missing();
        const offset=a.offset??0,content=typeof r.content==="string"?r.content:"",end=Math.min(content.length,offset+4000);
        return output(200,{...shape(r,select.note),content:content.slice(offset,end),nextOffset:end<content.length?end:null});
      }
      case "list_calendar_events":{
        const filter={...own};if(a.from||a.to)filter.date=dates(a.from,a.to);
        return pageQuery(Event,filter,select.event,{date:1,_id:1},a);
      }
      case "list_flashcard_decks":{
        const limit=a.limit??20,offset=a.offset??0;
        const rows=await FlashcardDeck.aggregate([...flashcardLibraryPipeline(uid),{$skip:offset},{$limit:limit+1}]).option({maxTimeMS:maxTime});
        return output(200,{items:rows.slice(0,limit),nextOffset:rows.length>limit?offset+limit:null});
      }
      case "list_flashcards":{
        const limit=a.limit??20,offset=a.offset??0;
        const r=await FlashcardDeck.findOne({...own,deckId:{$eq:a.deckId}}).select({_id:0,deckId:1,name:1,revision:1,language:1,cards:{$slice:[offset,limit+1]}}).maxTimeMS(maxTime).lean();
        if(!r)return missing();
        const cards=r.cards??[];
        return output(200,{deckId:r.deckId,name:r.name,revision:r.revision,language:r.language,cards:cards.slice(0,limit).map(c=>pick(c,"id front back reading example stage dueAt interval reviews lapses lastReviewedAt")),nextOffset:cards.length>limit?offset+limit:null});
      }
      case "list_study_sessions":{
        const filter={...own};if(a.from||a.to)filter.endedAt=dates(a.from,a.to);
        return pageQuery(StudySession,filter,select.session,{endedAt:-1,_id:1},a);
      }
      case "get_study_progress":{
        const range=dates(a.from,a.to);
        const [summary,tasksCompleted]=await Promise.all([
          StudySession.aggregate([{$match:{...own,startedAt:range}},{$group:{_id:null,sessions:{$sum:1},recordedSeconds:{$sum:"$durationSeconds"},verifiedSeconds:{$sum:{$cond:[{$eq:["$verified",true]},"$durationSeconds",0]}}}}]).option({maxTimeMS:maxTime}),
          Task.countDocuments({...own,completed:true,completedAt:range}).maxTimeMS(maxTime)
        ]);
        const r=summary[0]||{sessions:0,recordedSeconds:0,verifiedSeconds:0};
        return output(200,{from:a.from,to:a.to,tasksCompleted,...pick(r,"sessions recordedSeconds verifiedSeconds"),timeBoundary:"UTC; focus sessions counted by start time"});
      }
      case "get_visit_streak":{
        const r=await VisitStreak.findOne(own).select("count best totalDays lastDate timeZone").maxTimeMS(maxTime).lean();
        return output(200,r?pick(r,"count best totalDays lastDate timeZone"):{count:0,best:0,totalDays:0,lastDate:null});
      }
      default:return missing();
    }
  }
  async function write(name,a,uid,session){
    let handler,body,params={},query={},fields,kind;
    const {id,deckId,operationId,...rest}=a;
    switch(name){
      case "create_task":handler=handlers.createTask;body=rest;fields=select.task;break;
      case "update_task":handler=handlers.updateTask;body=rest;params={id};fields=select.task;break;
      case "create_subject":handler=handlers.createSubject;body=rest;fields=select.subject;break;
      case "create_note":handler=handlers.createNote;body={...rest,offlineNonce:operationId};fields=select.note;break;
      case "update_note":handler=handlers.updateNote;body=rest;params={id};fields=select.note;break;
      case "create_calendar_event":handler=handlers.createEvent;body=rest;fields=select.event;break;
      case "update_calendar_event":handler=handlers.updateEvent;body=rest;params={id};fields=select.event;break;
      case "create_flashcard_deck":
        body={_id:deckId,...rest};
        try{makeDeck(body);}catch{return output(400);}
        handler=handlers.createDeck;kind="deck";break;
      case "add_flashcards":handler=handlers.changeDeck;body={action:"add",...rest};params={id:deckId};kind="deck";break;
      case "edit_flashcard":handler=handlers.changeDeck;body={action:"edit",...rest};params={id:deckId};kind="deck";break;
      case "rename_flashcard_deck":handler=handlers.changeDeck;body={action:"rename",...rest};params={id:deckId};kind="deck";break;
      case "review_flashcard":handler=handlers.changeDeck;body={action:"review",...rest};params={id:deckId};query={view:"review"};kind="review";break;
      case "save_exam_plan":
        if(!parseExamBatch(a))return output(400);
        handler=handlers.saveExamPlan;body=a;kind="plan";break;
      default:return missing();
    }
    const r=await invoke(handler,uid,body,params,query,session);
    if(r.status<200||r.status>=300)return output(r.status);
    // Existing idempotent note/deck creates may return an earlier record.
    // Never describe a conflicting prior record as a successful new write.
    if(name==="create_note"&&r.status===200){
      const existing=r.result;
      if(existing.title!==a.title.trim().replace(/\s+/g," ")||existing.content!==(a.content??"")||String(existing.subjectId??"")!==String(a.subjectId??"")||Boolean(existing.pinned)!==Boolean(a.pinned))return output(409);
    }
    if(name==="create_flashcard_deck"&&r.status===200){
      const expected=makeDeck(body),existing=r.result;
      const fields="id front back reading example";
      if(existing.name!==expected.name||existing.language!==expected.language||!Array.isArray(existing.cards)||JSON.stringify(existing.cards.map(c=>pick(c,fields)))!==JSON.stringify(expected.cards.map(c=>pick(c,fields))))return output(409);
    }
    if(kind==="deck")return output(r.status,{saved:true,deckId:r.result._id,name:r.result.name,revision:r.result.revision,cardCount:Array.isArray(r.result.cards)?r.result.cards.length:undefined,existing:name==="create_flashcard_deck"&&r.status===200});
    if(kind==="review")return output(r.status,{saved:true,...pick(r.result,"revision updatedAt card deckId _id")});
    if(kind==="plan")return output(r.status,{saved:true,tasks:r.result.tasks.map(t=>shape(t,select.task)),note:"Returned current saved tasks; existing tasks are never overwritten by a plan retry."});
    return output(r.status,{saved:true,item:shape(r.result,fields),...(name==="create_note"?{existing:r.status===200}:{})});
  }
  return {read,write};
}
function accountModels() {
  return {Task:require("../models/Task"),Subject:require("../models/Subject"),Note:require("../models/Note"),Event:require("../models/Event"),FlashcardDeck:require("../models/FlashcardDeck"),StudySession:require("../models/StudySession"),VisitStreak:require("../models/VisitStreak")};
}
function loadAccountData(){
  return createAccountData({
    models:accountModels(),
    handlers:Object.assign({},...["task","subject","note","event","flashcard"].map(k=>require("../routes/"+k+"Routes").accountMcpHandlers))
  });
}
function loadAccountTestData(connection) {
  const models = Object.fromEntries(Object.entries(accountModels()).map(([key, model]) => [
    key, connection.model(model.modelName, model.schema, model.collection.name),
  ]));
  const handlers=require("../routes/taskRoutes").createScopedTaskHandlers(models.Task,models.Subject);
  return createAccountData({ models, handlers });
}
module.exports={createAccountData,loadAccountData,loadAccountTestData};
