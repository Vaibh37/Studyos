import assert from "node:assert/strict";
import { documentFixture } from "./documentFixture.mjs";

export async function documentStudyJourney({newPage,WEB,API,emailForm,credentials,guest=true}) {
  const {context,page}=await newPage();
  const button=name=>page.getByRole("button",{name,exact:true});
  const visible=locator=>locator.waitFor({state:"visible",timeout:30_000});
  const dialog=page.getByRole("dialog",{name:"PDF reading workspace"});
  // A visible span can belong to a page about to be replaced by a resize.
  // Wait for the completed canvas/text render for the actual visible pane.
  const settled=()=>page.waitForFunction(()=>{
    const scroll=document.querySelector(".dst-page-scroll"),paper=scroll?.querySelector(".dst-paper");
    if(!paper||paper.dataset.ready!=="true")return false;
    const fit=document.querySelector(".dst-fit"),field=document.querySelector(".dst-pagination input");
    const style=getComputedStyle(scroll);
    const height=scroll.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom);
    return Math.abs(Number(paper.dataset.layoutWidth)-(scroll.clientWidth-32))<=2&&Math.abs(Number(paper.dataset.layoutHeight)-height)<=2&&paper.dataset.fit===fit.value&&paper.dataset.page===field.value;
  });
  const tile=page.locator(".n3-tile").filter({hasText:"ML reading fixture"});
  const open=async()=>{
    await page.goto(WEB+"/app/notes",{waitUntil:"domcontentloaded"});
    await visible(page.getByRole("heading",{name:"Notes",exact:true}));
    await button("Read PDF").click();await visible(dialog);
  };
  try{
    if(guest){
      await context.addInitScript(()=>{
        localStorage.setItem("studyos_guest_mode","true");
        localStorage.setItem("studyos_onboarding_v1:guest","completed");
      });
    }else await emailForm(page,credentials("DocumentStudy"),true);
    await open();
    await dialog.getByLabel("Choose PDF").setInputFiles({name:"ML reading fixture.pdf",mimeType:"application/pdf",buffer:documentFixture()});
    await visible(dialog.getByRole("heading",{name:"ML reading fixture.pdf",exact:true}));
    const span=dialog.locator(".dst-text-layer span").filter({hasText:"Gradient descent"});
    await settled();await visible(span);
    const fit=dialog.getByLabel("Page fit");
    const pageDimensions=()=>dialog.locator(".dst-page-scroll").evaluate(scroll=>{
      const page=scroll.querySelector(".dst-paper");
      return {width:page?.offsetWidth||0,height:page?.offsetHeight||0,availableWidth:scroll.clientWidth,availableHeight:scroll.clientHeight};
    });
    const initial=await pageDimensions();
    assert(initial.width>0&&initial.height>0&&initial.width<=initial.availableWidth&&initial.height<=initial.availableHeight,"Default full-page view fits the reading pane");
    assert.equal(await fit.inputValue(),"page");
    await fit.selectOption("width");
    await page.waitForFunction(()=>{const p=document.querySelector(".dst-paper"),s=document.querySelector(".dst-page-scroll");return p&&s&&p.offsetHeight>s.clientHeight;});
    await fit.selectOption("page");await settled();await visible(span);
    await button("Hide notes").click();await dialog.getByRole("region",{name:"Reading notes"}).waitFor({state:"hidden"});await settled();
    await button("Show notes").click();await visible(dialog.getByRole("region",{name:"Reading notes"}));await settled();await visible(span);
    await span.evaluate(el=>{const r=document.createRange();r.selectNodeContents(el);window.getSelection().removeAllRanges();window.getSelection().addRange(r);});
    await button("Add passage").click();await visible(dialog.locator(".dst-passage").filter({hasText:"Gradient descent"}));
    await button("Find in PDF").click();await dialog.getByLabel("Search PDF").fill("Autograd");
    await visible(dialog.getByText("1 matching page",{exact:true}));
    await dialog.locator(".dst-search-results button").filter({hasText:"Page 2"}).click();
    await settled();await visible(dialog.locator(".dst-text-layer span").filter({hasText:"Autograd"}));
    await button("Text").click();
    const transcript=dialog.getByLabel("Page transcript");
    await visible(transcript);await page.waitForFunction(()=>document.querySelector(".dst-page-transcript")?.textContent.includes("Autograd"));
    await transcript.evaluate(el=>{const r=document.createRange();r.selectNodeContents(el);window.getSelection().removeAllRanges();window.getSelection().addRange(r);});
    await button("Add passage").click();await visible(dialog.locator(".dst-passage").filter({hasText:"Autograd"}));
    await dialog.getByLabel("Your own notes").fill("My conclusion: differentiate the loss.");
    await button("Remember PDF").click();await visible(button("Remembered"));
    const post=!guest?page.waitForResponse(r=>r.url()===API+"/api/notes"&&r.request().method()==="POST"):null;
    await button("Save to Notes").click();
    if(post){
      const response=await post;assert(response.ok());
      const payload=response.request().postDataJSON();
      assert.equal(payload.title,"ML reading fixture");
      assert.match(payload.content,/Autograd/);
      assert(!("file" in payload));assert(!("data" in payload));
    }
    await visible(tile);
    await page.reload({waitUntil:"domcontentloaded"});
    await visible(tile);await tile.click();
    const link=page.getByRole("textbox",{name:"Note content"}).locator("a").filter({hasText:"Page 2"});
    await visible(link);
    const citation=await link.getAttribute("href");
    assert.match(citation,/^\/app\/notes\?source=[a-f0-9]{64}&page=2$/);
    await link.click();await visible(dialog);
    await settled();await visible(dialog.locator(".dst-text-layer span").filter({hasText:"Autograd"}));
    await button("Close PDF reader").click();
    if(guest){
      await page.setViewportSize({width:390,height:844});
      await open();
      await dialog.locator(".dst-library-row button").first().click();
      await settled();await visible(dialog.locator(".dst-text-layer span").filter({hasText:"Autograd"}));
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2));
      await button("Text").click();await visible(transcript);await page.waitForFunction(()=>document.querySelector(".dst-page-transcript")?.textContent.includes("Autograd"));
      await transcript.evaluate(el=>{const r=document.createRange();r.selectNodeContents(el);window.getSelection().removeAllRanges();window.getSelection().addRange(r);});
      await button("Add passage").click();await button("Notes · 1").click();
      await visible(dialog.locator(".dst-passage"));
      await button("Save to Notes").click();await dialog.waitFor({state:"hidden"});
      await open();
      await dialog.getByRole("button",{name:"Forget ML reading fixture.pdf"}).click();
      await dialog.locator(".dst-library-row").waitFor({state:"hidden"});
      await button("Close PDF reader").click();
      // A missing local file never resolves to an unrelated PDF. The user
      // must explicitly select the original, which is checked by its hash.
      await page.goto(WEB+citation);
      await visible(dialog.getByText("Reopen your source.",{exact:true}));
      await dialog.getByLabel("Choose PDF").setInputFiles({name:"other.pdf",mimeType:"application/pdf",buffer:Buffer.concat([documentFixture(),Buffer.from("\n")])});
      await visible(dialog.getByText("This is a different PDF. Choose the original file to open this citation.",{exact:true}));
      await dialog.getByLabel("Choose PDF").setInputFiles({name:"renamed original.pdf",mimeType:"application/pdf",buffer:documentFixture()});
      await settled();await visible(dialog.locator(".dst-text-layer span").filter({hasText:"Autograd"}));
      await button("Close PDF reader").click();
      await open();
      await dialog.getByLabel("Choose PDF").setInputFiles({name:"Scanned fixture.pdf",mimeType:"application/pdf",buffer:documentFixture({scanned:true})});
      await settled();await visible(button("Add page reference"));
      const scan=await pageDimensions();assert(scan.height>0&&scan.height<=scan.availableHeight&&scan.width<=scan.availableWidth,"Portrait scanned PDF fits on mobile");
      await button("Add page reference").click();await button("Notes · 1").click();
      await visible(dialog.getByText("Page reference · add your observations below."));
      await dialog.getByLabel("Your own notes").fill("Visual observation from scan.");
      await button("Save to Notes").click();await dialog.waitFor({state:"hidden"});
      const scannedTile=page.locator(".n3-tile").filter({hasText:"Scanned fixture"});await visible(scannedTile);
      // Saving selects the new note; on mobile its editor overlays the list.
      assert.equal(await scannedTile.getAttribute("aria-current"),"true");
      await visible(page.getByRole("textbox",{name:"Note content"}).locator("a").filter({hasText:"Page 1"}));
    }
    console.log("PASS "+(guest?"guest desktop/mobile":"authenticated")+" PDF rendering, source search, capture, real note and exact citation reopening");
  }catch(error){
    // Preserve a synthetic diagnostic before closing the test context. Never
    // print PDF excerpts, credentials, or note contents in logs.
    console.error("PDF journey failure:",await dialog.locator(".dst-error").textContent({timeout:500}).catch(()=>"No reader error message"));
    if(process.env.E2E_ARTIFACT_DIR){
      const {mkdir}=await import("node:fs/promises");const {join}=await import("node:path");
      await mkdir(process.env.E2E_ARTIFACT_DIR,{recursive:true});
      await page.screenshot({path:join(process.env.E2E_ARTIFACT_DIR,"pdf-"+(guest?"guest":"authenticated")+".png")}).catch(()=>{});
    }
    throw error;
  }finally{await context.close();}
}
