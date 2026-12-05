import { useCallback, useEffect, useRef, useState } from "react";

// The worker is created only by an explicit action. Termination cancels any
// download/inference, and leaving the dialog releases all model memory.
export default function useSemanticLearning() {
  const workerRef = useRef(null);
  const current = useRef(null);
  const [state, setState] = useState(null);
  const terminate = useCallback(() => {
    if (current.current) clearTimeout(current.current.timer);
    current.current = null;
    workerRef.current?.terminate();
    workerRef.current = null;
  }, []);
  useEffect(() => terminate, [terminate]);
  const reset = () => {
    if (current.current) terminate();
    setState(null);
  };
  const cancel = () => { terminate(); setState(null); };
  function analyze(evidence, answer) {
    if (current.current || !answer.trim()) return;
    try {
      const worker = workerRef.current || new Worker(new URL("../workers/learningSemantic.worker.js", import.meta.url), { type: "module" });
      workerRef.current = worker;
      const id = globalThis.crypto?.randomUUID?.() || String(Date.now());
      const finish = state => {
        if (current.current?.id !== id) return;
        clearTimeout(current.current.timer);
        current.current = null;
        setState(state);
      };
      const timer = setTimeout(() => {
        terminate();
        setState({ error: "Local AI timed out. You can still compare with your note." });
      }, 180_000);
      current.current = { id, timer };
      setState({ busy: true, message: "Preparing local model", progress: null });
      worker.onmessage = event => {
        const data = event.data;
        if (current.current?.id !== data.id) return;
        if (data.type === "progress") setState({ busy: true, message: data.message, progress: data.progress });
        else if (data.type === "result") finish({ passages: data.result });
        else if (data.type === "error") { finish({ error: data.message }); terminate(); }
      };
      worker.onerror = () => { finish({ error: "Local semantic feedback could not start. Compare with your note instead." }); terminate(); };
      worker.postMessage({ id, evidence, answer });
    } catch { terminate(); setState({ error: "Local semantic feedback is not supported on this device." }); }
  }
  const available = typeof Worker === "function" && typeof WebAssembly !== "undefined" && Boolean(globalThis.crypto?.subtle);
  return { available, state, analyze, reset, cancel };
}
