import { Capacitor, registerPlugin } from "@capacitor/core";
const device = registerPlugin("StudyOSDevice");
export const hasNativeDevice = () => Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("StudyOSDevice");
export function callDevice(method, options = {}) {
  if (!hasNativeDevice()) return Promise.reject(new Error("Android feature unavailable"));
  return device[method](options);
}
export const deviceStatus = () => callDevice("getStatus").catch(() => null);
export const setImmersive = enabled => { if (hasNativeDevice()) void callDevice("immersive", { enabled }).catch(() => {}); };
const dueAt=(date,time="09:00")=>{if(!date)return 0;const day=String(date).slice(0,10);const stamp=Date.parse(day+"T"+(time||"09:00").slice(0,5)+":00");return Number.isFinite(stamp)?stamp:0;};
export const syncOverview = (scope, tasks, events=null, progress=null) => {
  if (!scope || !Array.isArray(tasks) || !hasNativeDevice()) return;
  const completed = tasks.filter(task => task.completed).length;
  void callDevice("overview", { scope, pending: tasks.length - completed, completed }).catch(() => {});
  const rows=tasks.filter(t=>!t.completed&&t._id).map(t=>({id:String(t._id),kind:"task",title:String(t.title||"Task").slice(0,180),at:dueAt(t.dueDate,t.dueTime)})).sort((a,b)=>(a.at||Infinity)-(b.at||Infinity));
  const exams=Array.isArray(events)?events.filter(e=>e.type==="exam").map(e=>({id:"exam:"+e._id,kind:"exam",title:String(e.title||"Exam").slice(0,180),at:dueAt(e.date,"09:00")-86400000})):null;
  void callDevice("agenda",{scope,tasks:rows,...(exams?{exams}:{}),...(progress||{})}).catch(()=>{});

};
export function watchDevice(callback) {
  if (!hasNativeDevice()) return () => {};
  let disposed = false, handles = [];
  const add = promise => promise.then(handle => disposed ? handle.remove() : handles.push(handle)).catch(() => {});
  add(device.addListener("deviceChanged", callback));
  add(import("@capacitor/app").then(({App}) => App.addListener("appStateChange", ({ isActive }) => { if(isActive)callback(); })));
  return () => { disposed = true; handles.forEach(handle => void handle.remove()); handles = []; };
}
export function installNativeHaptics() {
  if (!hasNativeDevice()) return;
  let last = 0;
  document.addEventListener("click", event => {
    if (event.detail === 0 || Date.now() - last < 90) return;
    const target = event.target?.closest?.("button:not(:disabled), a[href], input[type=checkbox], input[type=radio]");
    if (!target || target.closest("[data-no-haptic]")) return;
    last = Date.now();
    void callDevice("haptic",{ confirm: target.matches(".native-permission-primary,.v2f-primary-action") }).catch(() => {});
  }, { passive: true });
}

export function installNativeKeyboard() {
  if (!hasNativeDevice()) return;
  let timer=0;
  device.addListener("keyboardChanged",({visible})=>{
    if(visible)document.documentElement.dataset.nativeKeyboard="open";
    else delete document.documentElement.dataset.nativeKeyboard;
    clearTimeout(timer);
    if(visible)timer=window.setTimeout(()=>{
      const active=document.activeElement;
      if(active?.matches?.("input:not([type=checkbox]):not([type=radio]),textarea,[contenteditable=true]")){
        const rect=active.getBoundingClientRect();
        if(rect.bottom>window.innerHeight-12||rect.top<0)active.scrollIntoView({block:"nearest",behavior:"instant"});
      }
    },120);
  }).catch(()=>{});
}

export function installNativeMemoryPolicy(onMemoryPressure) {
  if (!hasNativeDevice()) return;
  device.addListener("memoryPressure",onMemoryPressure).catch(()=>{});
  const visibility=()=>{document.documentElement.toggleAttribute("data-native-background",document.hidden);};
  document.addEventListener("visibilitychange",visibility);
  visibility();
}

export function installNativeAppearance(){if(!hasNativeDevice())return;const update=async()=>{const s=await deviceStatus();if(s?.materialYou&&/^#[0-9a-f]{6}$/i.test(s.accent||""))document.documentElement.style.setProperty("--native-accent",s.accent);else document.documentElement.style.removeProperty("--native-accent");};void update();watchDevice(update);}
