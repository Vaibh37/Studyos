import assert from "node:assert/strict";

export async function examPlanJourney({newPage, WEB, API, emailForm, credentials, guest = true}) {
  const {context,page}=await newPage();
  const button=name=>page.getByRole("button",{name,exact:true});
  const dialog=page.getByRole("dialog");
  const visible=locator=>locator.waitFor({state:"visible",timeout:30_000});
  const now=new Date();
  const localKey=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
  const future=new Date(now); future.setDate(future.getDate()+7);
  try {
    if(guest)await context.addInitScript(()=>{
      localStorage.setItem("studyos_guest_mode","true");
      localStorage.setItem("studyos_onboarding_v1:guest","completed");
    });
    else await emailForm(page,credentials("ExamPlan"),true);
    await page.goto(WEB+"/app/subjects",{waitUntil:"domcontentloaded"});
    await button("Plan exam").click();
    await visible(dialog.getByRole("heading",{name:"Plan an exam"}));
    await dialog.getByLabel("Exam name").fill("Algorithms fixture");
    await dialog.getByLabel("Exam date").fill(localKey(future));
    await dialog.getByLabel("Minutes per day").fill("20");
    await dialog.getByLabel(/Topics/).fill("Graph traversal\nBinary search");
    await button("Build schedule").click();
    await visible(dialog.getByText("4 tasks don't fit.",{exact:true}));
    assert(await button("Add 0 tasks").isDisabled());
    await button("Back").click();
    await dialog.getByLabel("Minutes per day").fill("90");
    await button("Build schedule").click();
    await visible(dialog.getByText(/All work fits/));
    assert.equal(await dialog.locator(".ep-row").count(),4);
    const post=!guest?page.waitForResponse(r=>r.url()===API+"/api/tasks/exam-plan"&&r.request().method()==="POST"):null;
    await button("Add 4 tasks").click();
    if(post){const response=await post;assert(response.ok(),await response.text());}
    await visible(dialog.getByText("Your plan is ready. All tasks are in Tasks and Calendar."));
    await visible(dialog.getByRole("progressbar",{name:"Exam tasks complete"}));
    assert.equal(await dialog.getByRole("progressbar").getAttribute("aria-valuenow"),"0");
    await dialog.getByRole("link",{name:"Open tasks"}).click();
    await visible(button("Mark Study: Graph traversal · 40m as complete"));
    await button("Mark Study: Graph traversal · 40m as complete").click();
    await visible(button("Mark Study: Graph traversal · 40m as incomplete"));
    // Exercise a real overdue deadline through the existing task editor.
    // This avoids browser-clock emulation across navigation and keeps both
    // the guest browser and signed-in server on the same calendar day.
    const binary = "Study: Binary search · 40m";
    await button("Edit " + binary).click();
    await page.locator(".task-edit-field").getByRole("button",{name:/^Due date:/}).click();
    // The portaled picker stays hidden until its positioning frame completes.
    // An early role count can therefore move away from the correct month.
    const picker = page.getByRole("dialog", { name: "Due date", exact: true });
    await visible(picker);
    const yesterday = new Date(now); yesterday.setDate(yesterday.getDate()-1);
    // Format the same calendar date in Chromium, not Node's potentially
    // different ICU version or locale data.
    const dateLabel = await page.evaluate(([year, month, day]) =>
      new Date(year, month, day).toLocaleDateString("en-IN", {
        weekday: "long", day: "numeric", month: "long", year: "numeric",
      }), [yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate()]);
    const yesterdayButton = picker.getByRole("button", { name: dateLabel, exact: true });
    if (!await yesterdayButton.count()) await picker.getByRole("button", { name: "Previous month", exact: true }).click();
    await visible(yesterdayButton);
    await yesterdayButton.click();
    await picker.waitFor({ state: "hidden" });
    await button("Save").click();
    await visible(button("Edit " + binary));
    await page.goto(WEB+"/app/subjects",{waitUntil:"domcontentloaded"});
    await button("View plans").click();
    await visible(dialog.getByText("1 task is overdue.",{exact:true}));
    assert.equal(await dialog.getByRole("progressbar").getAttribute("aria-valuenow"),"1");
    await button("Replan").click();
    await visible(dialog.getByRole("heading",{name:"Get back on track"}));
    assert.equal(await dialog.locator(".ep-row").count(),3);
    if (guest) {
      // Two tabs can commit during one millisecond (or with a skewed wall
      // clock). Force the same updatedAt to isolate that exact conflict.
      const other = await context.newPage();
      await other.goto(WEB);
      const changedDate = new Date(now); changedDate.setDate(changedDate.getDate() + 6);
      const readOrEdit = dueDate => other.evaluate(async ({ binary, dueDate }) => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open("studyos_guest_db");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          return await new Promise((resolve, reject) => {
            const tx = db.transaction("tasks", dueDate ? "readwrite" : "readonly");
            const store = tx.objectStore("tasks");
            let rows;
            tx.oncomplete = () => resolve(rows);
            tx.onabort = () => reject(tx.error);
            tx.onerror = () => reject(tx.error);
            const request = store.getAll();
            request.onsuccess = () => {
              rows = request.result;
              if (dueDate) {
                const row = rows.find(row => row.title === binary);
                row.dueDate = dueDate;
                store.put(row); // preserve the original updatedAt
              }
            };
          });
        } finally { db.close(); }
      }, { binary, dueDate });
      const before = await readOrEdit(localKey(changedDate));
      await button("Update dates").click();
      await visible(dialog.getByText(/This plan changed/));
      assert.deepEqual(await readOrEdit(null), before, "Stale recovery must roll back the entire transaction");
      await other.close();
      // Refresh after the conflict and replan from the new authoritative date.
      await button("Replan").click();
      await visible(dialog.getByRole("heading", {name:"Get back on track"}));
      await visible(dialog.getByText(/All work fits/));
    }
    const patch=!guest?page.waitForResponse(r=>r.url().startsWith(API+"/api/tasks/exam-plan/")&&r.request().method()==="PATCH"):null;
    await button("Update dates").click();
    if(patch){const response=await patch;assert(response.ok(),await response.text());}
    await visible(dialog.getByText("Dates updated. Completed work stayed untouched."));
    assert.equal(await dialog.getByRole("progressbar").getAttribute("aria-valuenow"),"1");
    await page.reload({waitUntil:"domcontentloaded"});
    await button("View plans").click();
    await visible(dialog.getByRole("heading",{name:"Your exam runway"}));
    assert.equal(await dialog.getByRole("progressbar").getAttribute("aria-valuenow"),"1");
    assert.equal(await dialog.getByText(/task is overdue/).count(),0);
    if(guest){
      await page.setViewportSize({width:390,height:844});
      assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+2));
    }
    console.log("PASS exam plan",guest?"guest":"account","capacity, task creation, completion, recovery, persistence");
  } finally {await context.close();}
}
