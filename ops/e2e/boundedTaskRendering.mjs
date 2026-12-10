import assert from "node:assert/strict";

export async function boundedTaskRenderingJourney({newPage,WEB}) {
  const {context,page} = await newPage();
  const button = name => page.getByRole("button",{name,exact:true});
  const rows = page.locator("#workspace-main .task-v2");
  const task = n => "Bounded task " + String(n).padStart(3,"0");
  try {
    await context.addInitScript(()=>{
      localStorage.setItem("studyos_guest_mode","true");
      localStorage.setItem("studyos_onboarding_v1:guest","completed");
    });
    await page.goto(WEB+"/app/tasks");
    await page.getByText("No tasks yet",{exact:true}).waitFor();
    await page.evaluate(async()=>{
      const db = await new Promise((resolve,reject)=>{
        const r=indexedDB.open("studyos_guest_db");r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
      });
      try {
        await new Promise((resolve,reject)=>{
          const tx=db.transaction("tasks","readwrite");
          tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
          const store=tx.objectStore("tasks");
          for(let i=0;i<320;i++){
            const id=String(i).padStart(3,"0"),completed=i>=215;
            const date=new Date(Date.UTC(2026,0,1)-i*1000).toISOString();
            store.put({_id:"bounded-"+id,title:"Bounded task "+id,priority:"medium",
              subjectId:null,subjectName:"",dueDate:null,dueTime:"",completed,
              completedAt:completed?date:null,createdAt:date,updatedAt:date});
          }
        });
      } finally {db.close();}
    });
    await page.reload();
    await button("Show more No deadline tasks").waitFor();
    assert.equal(await rows.count(),200);
    assert.deepEqual(await page.locator(".td-group-count").allTextContents(),["215","105"]);
    const search=page.getByRole("searchbox",{name:"Search tasks"});
    // Search must cover unmounted tasks, not just the current visible prefix.
    await search.fill(task(214));
    await button("Mark "+task(214)+" as complete").waitFor();
    assert.equal(await rows.count(),1);
    await search.fill("");
    await button("Show more No deadline tasks").waitFor();
    assert.equal(await rows.count(),200);
    // Adding a new task pushes the last visible row beyond the prefix.
    // Its unsaved inline edit must survive.
    await button("Edit "+task(99)).click();
    const edit=page.getByRole("textbox",{name:"Task",exact:true});
    await edit.fill("Retained draft at boundary");
    await page.getByRole("textbox",{name:"Task title",exact:true}).fill("Inserted before retained draft");
    await button("Add task").click();
    await button("Mark Inserted before retained draft as complete").waitFor();
    assert.equal(await edit.inputValue(),"Retained draft at boundary");
    await button("Save").click();
    await button("Mark Retained draft at boundary as complete").waitFor();
    // A move into the long completed group must not hide the acted-on task.
    await button("Mark Retained draft at boundary as complete").click();
    await button("Mark Retained draft at boundary as incomplete").waitFor();
    await page.waitForFunction(()=>document.querySelector('button[aria-label="Mark Retained draft at boundary as incomplete"]')?.disabled===false);
    await button("Show more No deadline tasks").click();
    await button("Mark "+task(199)+" as complete").waitFor();
    assert.equal(await page.evaluate(()=>document.activeElement?.closest(".task-v2")?.id?.startsWith("studyos-task-row-")),true);
    await button("Show more No deadline tasks").click();
    await button("Mark "+task(214)+" as complete").waitFor();
    await button("Show more Completed tasks").click();
    await button("Mark "+task(319)+" as incomplete").waitFor();
    assert.equal(await rows.count(),321);
    assert.equal(await page.locator("[data-task-remaining]").count(),0);
    assert.deepEqual(await page.locator(".td-group-count").allTextContents(),["215","106"]);
    // Persisted guest data remains the complete library, including late rows.
    await page.reload();
    await button("Show more No deadline tasks").waitFor();
    await search.fill("Retained draft at boundary");
    await button("Mark Retained draft at boundary as incomplete").waitFor();
    await search.fill("");
    await button("Show all No deadline tasks").click();
    await button("Mark "+task(214)+" as complete").waitFor();
    assert.equal(await rows.count(),315);
    await button("Show more Completed tasks").click();
    await button("Mark "+task(319)+" as incomplete").waitFor();
    assert.equal(await rows.count(),321);
    console.log("PASS bounded task groups retain full search, exact counts, inline drafts, mutation moves, reveal focus and persisted rows");
  } finally {await context.close();}
}
