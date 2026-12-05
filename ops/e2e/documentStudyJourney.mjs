import assert from "node:assert/strict";
import { documentFixture } from "./documentFixture.mjs";

export async function documentStudyJourney({newPage,WEB,API,emailForm,credentials,guest=true}) {
  const {context,page}=await newPage();
  const button=name=>page.getByRole("button",{name,exact:true});
  const visible=locator=>locator.waitFor({state:"visible",timeout:30_000});
  const dialog=page.getByRole("dialog",{name:"PDF reading workspace"});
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
    await visible(span);
    await span.evaluate(el=>{const r=document.createRange();r.selectNodeContents(el);window.getSelection().removeAllRanges();window.getSelection().addRange(r);});
    await button("Add passage").click();await visible(dialog.locator(".dst-passage").filter({hasText:"Gradient descent"}));
    await button("Find in PDF").click();await dialog.getByLabel("Search PDF").fill("Autograd");
    await visible(dialog.getByText("1 matching page",{exact:true}));
    await dialog.locator(".dst-search-results button").filter({hasText:"Page 2"}).click();
    await visible(dialog.locator(".dst-text-layer span").filter({hasText:"Autograd"}));
    await button("Text").click();
    const transcript=dialog.getByLabel("Page transcript");
    await visible(transcript);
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
    await visible(dialog.locator(".dst-text-layer span").filter({hasText:"Autograd"}));
    await button("Close PDF reader").click();
    if(guest){
      await page.setViewportSize({width:390,height:844});
      await open();
      await dialog.locator(".dst-library-row button").first().click();
      await visible(dialog.locator(".dst-text-layer span").filter({hasText:"Autograd"}));
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2));
      await button("Text").click();await visible(transcript);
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
      await visible(dialog.locator(".dst-text-layer span").filter({hasText:"Autograd"}));
    }
    console.log("PASS "+(guest?"guest desktop/mobile":"authenticated")+" PDF rendering, source search, capture, real note and exact citation reopening");
  }finally{await context.close();}
}
