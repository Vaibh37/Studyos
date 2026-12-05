import { useEffect,useRef,useState } from "react";
import { ArrowLeft,BookOpen,Check,ChevronLeft,ChevronRight,FileText,Search,Plus,Trash2,X } from "./icons";
import DialogSurface from "./DialogSurface";
import { MAX_PDF_BYTES,MAX_PDF_PAGES,MAX_CAPTURE,MAX_PASSAGES,documentName,pageNumber,pageText,searchPage,buildDocumentNote,readerScale,readerTitle } from "../services/documentStudyCore.mjs";
import { listDocuments,getDocumentFile,rememberDocument,updateDocumentPage,forgetDocument } from "../services/documentLibrary";
import "./DocumentStudy.css";

const hash = async bytes => [...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(value=>value.toString(16).padStart(2,"0")).join("");
const errorMessage = error => error?.message || "Something went wrong with the document.";
const closeTask = task => { if(task)void task.destroy().catch(()=>{}); };

function PdfPage({document,engine,page,zoom,fit,textMode,onSelection,onPageText,onError}) {
  const scroll=useRef(null),stage=useRef(null);
  const [size,setSize]=useState(null);
  const [status,setStatus]=useState("Rendering page…");
  const [text,setText]=useState("");
  useEffect(()=>{
    if(!scroll.current)return;
    const resize=new ResizeObserver(entries=>{
      const {width,height}=entries[0].contentRect;
      if(width<40||height<40)return;
      const next={width:Math.floor(width-32),height:Math.floor(height)};
      setSize(previous=>previous?.width===next.width&&previous?.height===next.height?previous:next);
    });
    resize.observe(scroll.current);return()=>resize.disconnect();
  },[]);
  useEffect(()=>{
    if(!size)return;
    let active=true,renderTask,textLayer,pageProxy;
    const node=stage.current;
    setStatus("Rendering page…");setText("");onPageText(null);onSelection("");
    node.replaceChildren();
    const run=async()=>{
      pageProxy=await document.proxy.getPage(page);
      if(!active)return;
      const natural=pageProxy.getViewport({scale:1});
      if(!Number.isFinite(natural.width)||!Number.isFinite(natural.height)||natural.width<=0||natural.height<=0)throw Error("This page has invalid dimensions.");
      const scale=readerScale(natural.width,natural.height,size.width,size.height,fit,zoom);
      const viewport=pageProxy.getViewport({scale});
      // Keep even unusually large paper sizes from exhausting browser memory.
      const ratio=Math.min(window.devicePixelRatio||1,2,Math.sqrt(8_000_000/(viewport.width*viewport.height)),4096/viewport.width,4096/viewport.height);
      const paper=documentNode("div","dst-paper");
      paper.dataset.layoutWidth=String(size.width);paper.dataset.layoutHeight=String(size.height);paper.dataset.fit=fit;paper.dataset.page=String(page);
      paper.style.width=viewport.width+"px";paper.style.height=viewport.height+"px";
      paper.style.setProperty("--total-scale-factor",String(scale*(pageProxy.userUnit||1)));
      paper.style.setProperty("--scale-round-x","1px");paper.style.setProperty("--scale-round-y","1px");
      const canvas=documentNode("canvas","dst-canvas");
      canvas.width=Math.max(1,Math.floor(viewport.width*ratio));canvas.height=Math.max(1,Math.floor(viewport.height*ratio));
      canvas.style.width=viewport.width+"px";canvas.style.height=viewport.height+"px";
      canvas.setAttribute("aria-label","Rendered PDF page "+page);
      const layer=documentNode("div","dst-text-layer");layer.setAttribute("aria-label","Selectable PDF text");
      paper.append(canvas,layer);node.append(paper);
      renderTask=pageProxy.render({canvas,viewport,transform:ratio===1?null:[ratio,0,0,ratio,0,0],annotationMode:engine.annotationMode});
      const textTask=pageProxy.getTextContent().then(async content=>{
        if(!active)return;
        const value=pageText(content);
        setText(value);
        textLayer=new engine.TextLayer({textContentSource:content,container:layer,viewport});
        // PDF.js measures the unrotated text layer, then rotates it onto the canvas.
        const rotated=viewport.rotation%180!==0;
        layer.style.width=(rotated?viewport.height:viewport.width)+"px";
        layer.style.height=(rotated?viewport.width:viewport.height)+"px";
        await textLayer.render();
        return value;
      }).catch(error=>{if(active){onError("Text selection is unavailable on this page. You can still read the PDF.");console.warn(error?.name||"PDF text error");}});
      await renderTask.promise;
      const extracted=await textTask;
      if(active){paper.dataset.ready="true";setStatus("");onPageText(extracted??null);}
    };
    void run().catch(error=>{if(active){setStatus("Could not render this page.");onError(errorMessage(error));}});
    return()=>{active=false;renderTask?.cancel();textLayer?.cancel();node.replaceChildren();};
  },[document,engine,page,zoom,fit,size,onSelection,onPageText,onError]);
  useEffect(()=>{if(scroll.current)scroll.current.scrollTo({top:0,left:0});},[document,page,fit]);
  useEffect(()=>{
    const select=()=>{
      const selection=window.getSelection();
      if(!selection||selection.isCollapsed)return;
      const containing=node=>(node instanceof Element?node:node?.parentElement)?.closest(".dst-text-layer, .dst-page-transcript");
      const a=containing(selection.anchorNode), f=containing(selection.focusNode);
      if(!a||a!==f||!scroll.current?.contains(a))return;
      const value=selection.toString().trim();
      if(value)onSelection(value.slice(0,MAX_CAPTURE));
    };
    documentGlobal().addEventListener("selectionchange",select);
    return()=>documentGlobal().removeEventListener("selectionchange",select);
  },[onSelection]);
  return <div className="dst-page-scroll" ref={scroll}>
    {status&&<div className="dst-render-status" role="status">{status}</div>}
    <div className="dst-page-stage" ref={stage} hidden={textMode}/>
    {textMode&&<article className="dst-page-transcript" aria-label="Page transcript">{text||(!status?"This page has no embedded text. Scanned pages can be read visually, but text capture requires a text-based PDF.":"Extracting text…")}</article>}
  </div>;
}
function documentNode(tag,className){const node=documentGlobal().createElement(tag);node.className=className;return node;}
const documentGlobal=()=>window.document;

export default function DocumentStudy({owner,initialSource,initialPage,onDismiss,onSave}) {
  const [library,setLibrary]=useState([]);
  const [doc,setDoc]=useState(null),[engine,setEngine]=useState(null);
  const [opening,setOpening]=useState(false),[saving,setSaving]=useState(false),[uncertain,setUncertain]=useState(false);
  const [error,setError]=useState(""),[notice,setNotice]=useState("");
  const [requiredSource,setRequiredSource]=useState(initialSource||"");
  const [page,setPage]=useState(1),[pageField,setPageField]=useState("1"),[zoom,setZoom]=useState(1),[fit,setFit]=useState("page");
  const [notesVisible,setNotesVisible]=useState(true);
  const [textMode,setTextMode]=useState(false),[currentText,setCurrentText]=useState(null);
  const [selection,setSelection]=useState(""),[passages,setPassages]=useState([]),[annotation,setAnnotation]=useState("");
  const [search,setSearch]=useState(""),[searchOpen,setSearchOpen]=useState(false),[matches,setMatches]=useState([]),[searched,setSearched]=useState(0),[searchDone,setSearchDone]=useState(false);
  const [mobilePane,setMobilePane]=useState("read"),[remembered,setRemembered]=useState(false),[remembering,setRemembering]=useState(false);
  const fileInput=useRef(null),taskRef=useRef(null),sequence=useRef(0),alive=useRef(true),saveRef=useRef(false);
  const currentFile=useRef(null);
  const searchCache=useRef({id:"",pages:new Map(),characters:0});
  const dirty=passages.length>0||Boolean(annotation.trim());

  const loadLibrary=async()=>{
    try{const rows=await listDocuments(owner);if(alive.current)setLibrary(rows);}
    catch{if(alive.current)setNotice("Remembered PDFs are unavailable in this browser. You can still read and save notes.");}
  };
  const clearReader=()=>{
    sequence.current++;closeTask(taskRef.current);taskRef.current=null;currentFile.current=null;searchCache.current={id:"",pages:new Map(),characters:0};
    setDoc(null);setPassages([]);setAnnotation("");setSearch("");setMatches([]);setSelection("");setCurrentText(null);setNotice("");setError("");setUncertain(false);
  };
  const canLeave=()=>!dirty||window.confirm("Discard your unsaved reading note? The original PDF will not be changed.");
  const dismiss=()=>{if(!saveRef.current&&canLeave())onDismiss();};
  const toLibrary=()=>{if(saveRef.current||!canLeave())return;clearReader();setRequiredSource("");setOpening(false);void loadLibrary();};

  const openFile=async(file,{expectedId="",startPage=1,stored=false}={})=>{
    if(!file||saveRef.current)return;
    if(file.size<=0||file.size>MAX_PDF_BYTES){setError("Choose a PDF no larger than 25 MB.");return;}
    const seq=++sequence.current;
    closeTask(taskRef.current);taskRef.current=null;
    setOpening(true);setError("");setNotice("");setDoc(null);setPassages([]);setAnnotation("");setSearch("");setMatches([]);setSelection("");setUncertain(false);
    let timer,task;
    try{
      const bytes=new Uint8Array(await file.arrayBuffer());
      if(!new TextDecoder().decode(bytes.slice(0,1024)).includes("%PDF-"))throw Error("This file does not appear to be a PDF.");
      const id=await hash(bytes);
      if(expectedId&&id!==expectedId)throw Error("This is a different PDF. Choose the original file to open this citation.");
      const pdf=await import("../services/pdfEngine");
      if(!alive.current||seq!==sequence.current)return;
      task=pdf.openPdf(bytes);taskRef.current=task;
      const result=await Promise.race([task.promise,new Promise((_,reject)=>{
        task.onPassword=()=>reject(Error("Password-protected PDFs are not supported in the reader."));
        timer=setTimeout(()=>reject(Error("This PDF took too long to open. Try a smaller document.")),30_000);
      })]);
      if(!alive.current||seq!==sequence.current){closeTask(task);return;}
      if(result.numPages<1||result.numPages>MAX_PDF_PAGES)throw Error("Choose a PDF with up to 500 pages.");
      currentFile.current=file;
      searchCache.current={id,pages:new Map(),characters:0};
      const name=documentName(file.name);
      setEngine(pdf);setDoc({id,name,pages:result.numPages,proxy:result});setRemembered(stored);
      const next=pageNumber(startPage,result.numPages);setPage(next);setPageField(String(next));setZoom(1);setFit("page");setNotesVisible(true);setTextMode(false);
      setSearchOpen(false);setMobilePane("read");setRequiredSource("");
    }catch(error){
      if(task===taskRef.current){closeTask(task);taskRef.current=null;}
      if(alive.current&&seq===sequence.current)setError(errorMessage(error));
    }finally{clearTimeout(timer);if(alive.current&&seq===sequence.current)setOpening(false);}
  };
  const openRemembered=async(id,startPage)=>{
    try{
      const record=await getDocumentFile(owner,id);
      if(!alive.current)return;
      if(!record){setRequiredSource(id);setNotice("This source is not remembered on this device. Choose the original PDF.");return;}
      await openFile(new File([record.file],record.name,{type:"application/pdf"}),{expectedId:id,startPage:startPage||record.lastPage,stored:true});
    }catch(error){if(alive.current)setError(errorMessage(error));}
  };
  useEffect(()=>{
    alive.current=true;void loadLibrary();
    if(initialSource)void openRemembered(initialSource,initialPage);
    const overflow=documentGlobal().body.style.overflow;documentGlobal().body.style.overflow="hidden";
    return()=>{alive.current=false;sequence.current++;closeTask(taskRef.current);taskRef.current=null;documentGlobal().body.style.overflow=overflow;};
  },[owner,initialSource,initialPage]);
  useEffect(()=>{
    if(!dirty)return;
    const guard=event=>{event.preventDefault();event.returnValue="";};
    window.addEventListener("beforeunload",guard);return()=>window.removeEventListener("beforeunload",guard);
  },[dirty]);
  useEffect(()=>{
    if(!doc||!remembered)return;
    const timer=setTimeout(()=>void updateDocumentPage(owner,doc.id,page).catch(()=>{}),300);
    return()=>clearTimeout(timer);
  },[owner,doc,remembered,page]);
  useEffect(()=>{
    const q=search.trim();
    if(!doc||!searchOpen||q.length<2)return;
    let active=true;
    setMatches([]);setSearched(0);setSearchDone(false);
    const timer=setTimeout(async()=>{
      const results=[];
      try{
        for(let i=1;i<=doc.pages;i++){
          if(!active)return;
          const cache=searchCache.current;
          let text=cache.id===doc.id?cache.pages.get(i):undefined;
          if(text===undefined){
            const proxy=await doc.proxy.getPage(i);
            const content=await proxy.getTextContent();
            if(!active)return;
            text=pageText(content);
            if(searchCache.current===cache&&cache.id===doc.id&&cache.characters+text.length<=4_000_000){
              cache.pages.set(i,text);cache.characters+=text.length;
            }
          }
          if(!active)return;
          const result=searchPage(text,q);
          if(result&&results.length<80)results.push({page:i,...result});
          if(i%5===0||i===doc.pages){setMatches([...results]);setSearched(i);await new Promise(resolve=>setTimeout(resolve,0));}
        }
        if(active)setSearchDone(true);
      }catch(error){if(active){setError("Could not search every page. Try opening the PDF again.");setSearchDone(true);}}
    },220);
    return()=>{active=false;clearTimeout(timer);};
  },[doc,search,searchOpen]);

  const goTo=value=>{
    const next=pageNumber(value,doc?.pages||1);
    setPageField(String(next));
    if(next===page)return;
    setPage(next);setSelection("");setCurrentText(null);setNotice("");
  };
  const capture=()=>{
    const text=selection.trim();
    if(!text||passages.length>=MAX_PASSAGES)return;
    if(passages.some(item=>item.page===page&&item.text===text)){setNotice("This passage is already in your notes.");return;}
    setPassages(items=>[...items,{id:crypto.randomUUID(),page,text}]);setSelection("");
    window.getSelection()?.removeAllRanges();setNotice("Passage added to your notes.");
    if(!notesVisible)setNotesVisible(true);
  };
  const capturePage=()=>{
    if(passages.length>=MAX_PASSAGES)return;
    if(passages.some(item=>item.page===page&&item.kind==="page")){setNotice("This page is already in your notes.");return;}
    setPassages(items=>[...items,{id:crypto.randomUUID(),page,kind:"page",text:""}]);setNotice("Page reference added to your notes.");
    if(!notesVisible)setNotesVisible(true);
  };
  const remember=async()=>{
    if(!doc||!currentFile.current||remembering)return;
    setRemembering(true);setError("");
    try{await rememberDocument(owner,doc,currentFile.current,page);if(alive.current){setRemembered(true);setNotice("PDF remembered on this browser.");void loadLibrary();}}
    catch(error){if(alive.current)setError(errorMessage(error));}
    finally{if(alive.current)setRemembering(false);}
  };
  const forget=async(id)=>{
    try{await forgetDocument(owner,id);if(alive.current){if(doc?.id===id)setRemembered(false);await loadLibrary();}}
    catch(error){if(alive.current)setError(errorMessage(error));}
  };
  const save=async()=>{
    if(!doc||!dirty||saveRef.current||uncertain)return;
    saveRef.current=true;setSaving(true);setError("");
    try{await onSave(buildDocumentNote(doc,passages,annotation));}
    catch(error){if(alive.current){setError(errorMessage(error));setUncertain(Boolean(error?.uncertain));}}
    finally{saveRef.current=false;if(alive.current)setSaving(false);}
  };
  const copy=async()=>{
    try{await navigator.clipboard.writeText(buildDocumentNote(doc,passages,annotation).content);setNotice("Reading note copied.");}
    catch{setError("Could not copy the reading note. Your draft is still here.");}
  };
  const choose=()=>fileInput.current?.click();
  return <div className="dst-overlay"><DialogSurface className="dst-dialog" aria-label="PDF reading workspace" initialFocus=".dst-close" onDismiss={dismiss}>
    <input type="file" ref={fileInput} accept="application/pdf,.pdf" className="dst-hidden" aria-label="Choose PDF"
      onChange={event=>{const file=event.target.files?.[0];event.target.value="";if(file)void openFile(file,{expectedId:requiredSource,startPage:initialSource===requiredSource?initialPage:1});}}/>
    <header className="dst-header">
      <div className="dst-header-left">
        {doc&&<button type="button" className="dst-icon" aria-label="Back to PDF library" disabled={saving} onClick={toLibrary}><ArrowLeft size={19}/></button>}
        <div className="dst-brand"><BookOpen size={21}/></div>
        <div className="dst-header-copy"><h2 title={doc?.name}>{doc?readerTitle(doc.name):"Read a PDF"}</h2><span>{doc?doc.pages+" pages · PDF reader":"Make your reading useful."}</span></div>
      </div>
      <div className="dst-header-actions">
        {doc&&<button type="button" className="dst-quiet dst-notes-toggle" aria-pressed={notesVisible} onClick={()=>setNotesVisible(v=>!v)}>{notesVisible?"Hide notes":"Show notes"}</button>}
        {doc&&<button type="button" className="dst-quiet" disabled={remembering||remembered||saving} onClick={remember}>{remembered?<><Check size={15}/> Remembered</>:remembering?"Remembering…":"Remember PDF"}</button>}
        <button type="button" className="dst-icon dst-close" aria-label="Close PDF reader" disabled={saving} onClick={dismiss}><X size={21}/></button>
      </div>
    </header>
    {!doc?<div className="dst-picker">
      <div className="dst-intro"><span className="dst-kicker">SOURCE-BASED STUDY</span><h1>{requiredSource?"Reopen your source.":"Read. Capture. Remember."}</h1>
        <p>{requiredSource?"Choose the same PDF to jump back to the cited page.":"Open a textbook, paper or lecture PDF. Capture the passages that matter, then save a source-cited note."}</p>
        <button type="button" className="dst-upload" onClick={choose} disabled={opening} onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();if(!opening&&event.dataTransfer.files[0])void openFile(event.dataTransfer.files[0],{expectedId:requiredSource,startPage:initialPage});}}>
          <FileText size={29}/><strong>{opening?"Opening PDF…":"Choose a PDF"}</strong><span>{opening?"Preparing the document":"or drop a file here · up to 25 MB / 500 pages"}</span>
        </button>
        <p className="dst-privacy">The PDF is read on this device. It is never uploaded. Remembering a PDF keeps an unencrypted local copy, even after sign-out. Use only a trusted browser. Only notes you choose to save are synced.</p>
        {requiredSource&&<button className="dst-quiet" type="button" onClick={()=>{setRequiredSource("");setError("");}}>Browse other PDFs</button>}
        {error&&<p role="alert" className="dst-error">{error}</p>}{notice&&<p role="status" className="dst-notice">{notice}</p>}
      </div>
      {library.length>0&&!requiredSource&&<section className="dst-library"><h3>Remembered on this browser</h3>
        {library.map(item=><div className="dst-library-row" key={item.id}><button type="button" disabled={opening} onClick={()=>void openRemembered(item.id)}><FileText size={20}/><span><strong>{item.name}</strong><small>Page {item.lastPage} of {item.pages} · {(item.size/1024/1024).toFixed(1)} MB</small></span><ChevronRight size={18}/></button><button type="button" className="dst-icon" onClick={()=>void forget(item.id)} aria-label={"Forget "+item.name}><Trash2 size={17}/></button></div>)}
      </section>}
    </div>:<>
      <div className="dst-mobile-tabs"><button type="button" aria-pressed={mobilePane==="read"} onClick={()=>setMobilePane("read")}>Document</button><button type="button" aria-pressed={mobilePane==="notes"} onClick={()=>setMobilePane("notes")}>Notes{passages.length?" · "+passages.length:""}</button></div>
      <div className={"dst-body dst-pane-"+mobilePane+(notesVisible?"":" dst-notes-hidden")}>
        <section className="dst-reading" aria-label="PDF document">
          <div className="dst-toolbar">
            <div className="dst-pagination"><button className="dst-icon" type="button" disabled={page===1} onClick={()=>goTo(page-1)} aria-label="Previous page"><ChevronLeft size={18}/></button>
              <form onSubmit={event=>{event.preventDefault();goTo(pageField);}}><input aria-label="Page number" type="number" min="1" max={doc.pages} value={pageField} onChange={e=>setPageField(e.target.value)} onBlur={()=>goTo(pageField)}/><span>/ {doc.pages}</span></form>
              <button className="dst-icon" type="button" disabled={page===doc.pages} onClick={()=>goTo(page+1)} aria-label="Next page"><ChevronRight size={18}/></button></div>
            <div className="dst-viewtools"><select className="dst-fit" aria-label="Page fit" value={fit} disabled={textMode} onChange={event=>{setFit(event.target.value);setZoom(1);setSelection("");}}><option value="page">Fit page</option><option value="width">Fit width</option></select><div className="dst-zoom-group"><button type="button" className="dst-icon" aria-label="Zoom out" disabled={zoom<=.5||textMode} onClick={()=>{setZoom(v=>Math.max(.5,v-.25));setSelection("");}}>−</button><button type="button" className="dst-quiet dst-zoom" onClick={()=>{setZoom(1);setSelection("");}} disabled={textMode} title="Reset zoom" aria-label="Reset zoom">{Math.round(zoom*100)}%</button><button type="button" className="dst-icon" aria-label="Zoom in" disabled={zoom>=3||textMode} onClick={()=>{setZoom(v=>Math.min(3,v+.25));setSelection("");}}>+</button></div>
              <button className="dst-quiet" type="button" aria-pressed={textMode} onClick={()=>{setSelection("");setTextMode(v=>!v);}}>{textMode?"Page":"Text"}</button>
              <button className="dst-icon" type="button" aria-label="Find in PDF" aria-pressed={searchOpen} onClick={()=>setSearchOpen(v=>!v)}><Search size={18}/></button></div>
          </div>
          {searchOpen&&<div className="dst-search-box"><label><Search size={16}/><input autoFocus aria-label="Search PDF" placeholder="Find a term or phrase…" value={search} maxLength={120} onChange={e=>setSearch(e.target.value)}/></label>
            {search.trim().length>=2&&<><small role="status">{searchDone?(matches.length?matches.length+(matches.length===80?"+":"")+(matches.length===1?" matching page":" matching pages"):"No matching pages"):"Searching "+searched+" / "+doc.pages+" pages…"}</small>
              <div className="dst-search-results">{matches.map(result=><button type="button" key={result.page} onClick={()=>{goTo(result.page);setSearchOpen(false);}}><strong>Page {result.page}</strong><span>{result.before}<mark>{result.match}</mark>{result.after}</span></button>)}</div></>}
          </div>}
          <PdfPage document={doc} engine={engine} page={page} zoom={zoom} fit={fit} textMode={textMode} onSelection={setSelection} onPageText={setCurrentText} onError={setError}/>
          <div className="dst-reader-footer"><div><span>{currentText===null?"Preparing page…":currentText?"Select text to capture a passage.":"Scanned page · no selectable text"}</span></div>{currentText===""?<button className="dst-primary" type="button" disabled={passages.length>=MAX_PASSAGES||saving} onClick={capturePage}><Plus size={16}/> Add page reference</button>:<button className="dst-primary" type="button" onPointerDown={event=>{if(event.pointerType==="mouse")event.preventDefault();}} disabled={!selection||passages.length>=MAX_PASSAGES||saving} onClick={capture}><Plus size={16}/> Add passage</button>}</div>
        </section>
        <section className="dst-notes" aria-label="Reading notes">
          <div className="dst-notes-heading"><h3>Reading notes</h3><span>{passages.length} captured</span></div>
          {notice&&<p role="status" className="dst-notice">{notice}</p>}{error&&<p role="alert" className="dst-error">{error}</p>}
          <div className="dst-notes-scroll">
            {passages.length?passages.map(item=><article className="dst-passage" key={item.id}><div><button type="button" onClick={()=>{goTo(item.page);setMobilePane("read");}}>Page {item.page} <ChevronRight size={13}/></button><button className="dst-icon" type="button" disabled={saving} onClick={()=>setPassages(items=>items.filter(p=>p.id!==item.id))} aria-label={"Remove passage from page "+item.page}><X size={15}/></button></div>{item.kind==="page"?<p className="dst-page-reference">Page reference · add your observations below.</p>:<blockquote>{item.text}</blockquote>}</article>):<div className="dst-empty-note"><BookOpen size={20}/><p>Capture a passage to keep its page reference.</p></div>}
            <label className="dst-annotation"><span>Your own notes</span><textarea value={annotation} disabled={saving} maxLength={20000} onChange={e=>setAnnotation(e.target.value)} placeholder="Write as you read…"/></label>
          </div>
          <footer className="dst-note-footer"><p>{remembered?"Citations reopen this PDF on this device.":"Citations prompt you to reopen the original PDF."}</p><div><button className="dst-quiet" type="button" disabled={!dirty||saving} onClick={copy}>Copy note</button><button className="dst-primary" type="button" disabled={!dirty||saving||uncertain} onClick={save}>{saving?"Saving…":"Save to Notes"}</button></div></footer>
        </section>
      </div>
    </>}
  </DialogSurface></div>;
}
