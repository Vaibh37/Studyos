import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

// Uses the actual isolated Firebase emulator and disposable Mongo backend.
// The worker is allowed only for this journey; all other contexts block it.
export async function offlineWorkspaceJourney({newPage,WEB,API,emailForm,credentials,go,button,visible,responseFor}) {
  const {context,page}=await newPage(false,{serviceWorkers:"allow"});
  const account=credentials("OfflineWorkspace");
  const editor=page.locator('[contenteditable="true"][aria-label="Note content"]');
  const title=page.getByRole("textbox",{name:"Note title"});
  try {
    await emailForm(page,account,true);
    await go(page,"/app/notes","Notes");
    const created=await responseFor(page,"POST",/^\/api\/notes$/,()=>button(page,"New note").click());
    const original=await created.json();
    await visible(editor);
    await responseFor(page,"PUT",/^\/api\/notes\/[^/]+$/,async()=>{
      await title.fill("Offline original");
      await editor.fill("Cloud baseline");
      await button(page,"Save note").click();
    });
    await visible(page.getByText("Saved",{exact:true}).first());
    await go(page,"/app/settings?section=data","Settings");
    await button(page,"Make available offline").click();
    await visible(page.getByText("Ready for offline study",{exact:true}),60000);
    await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
    await go(page,"/app/notes","Notes");
    const tile=name=>page.locator(".n3-tile").filter({has:page.getByText(name,{exact:true})});
    await tile("Offline original").click();
    await visible(editor);
    // The browser actually loses network access; both lazy modules and private
    // copies must work after a reload, not merely within an already open tab.
    await context.setOffline(true);
    await editor.fill("Edited without internet");
    await button(page,"Save note").click();
    await visible(page.getByText("Saved on this device",{exact:true}));
    await page.reload({waitUntil:"domcontentloaded"});
    await visible(tile("Offline original"));
    await tile("Offline original").click();
    await visible(editor);
    assert.match(await editor.innerText(),/Edited without internet/);
    await button(page,"New note").click();
    await visible(tile("Untitled Note"));
    await page.waitForFunction(()=>document.querySelector('[aria-label="Note title"]')?.value==="Untitled Note");
    await title.fill("Created offline");
    await editor.fill("Durable local note");
    await button(page,"Save note").click();
    await visible(tile("Created offline"));
    await visible(page.getByText("Saved on this device",{exact:true}));
    await go(page,"/app/tasks","Tasks");
    await go(page,"/app/notes","Notes");
    await visible(tile("Created offline"));
    await visible(tile("Offline original"));
    const updated=page.waitForResponse(r=>r.url()===API+"/api/notes/"+original._id && r.request().method()==="PUT"&&r.ok());
    const inserted=page.waitForResponse(r=>r.url()===API+"/api/notes" && r.request().method()==="POST"&&r.ok());
    await context.setOffline(false);
    const [update,insert]=await Promise.all([updated,inserted]);
    assert.match((await update.json()).content,/Edited without internet/);
    assert.equal((await insert.json()).title,"Created offline");
    await go(page,"/app/settings?section=data","Settings");
    await visible(page.getByText("Ready for offline study",{exact:true}));
    await button(page,"Remove offline access").click();
    await visible(button(page,"Make available offline"));
    assert(await page.evaluate(()=>new Promise((resolve,reject)=>{
      const request=indexedDB.open("studyos-offline-v1",1);
      request.onsuccess=()=>{
        const db=request.result,read=db.transaction("workspace").objectStore("workspace").get("active");
        read.onsuccess=()=>{db.close();resolve(!read.result);};read.onerror=()=>reject(read.error);
      };
      request.onerror=()=>reject(request.error);
    })));
    // Fresh cloud reads verify the saved result survives removing local copies.
    await delay(100);
    await go(page,"/app/notes","Notes");
    await visible(tile("Created offline"));
    await visible(tile("Offline original"));
    console.log("PASS signed-in offline shell, durable notes, reconnection sync and private local removal");
  } finally { await context.setOffline(false);await context.close(); }
}
