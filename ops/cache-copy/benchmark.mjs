// Synthetic JSON-only fixture: intentionally no application accounts or network.
export function workloads() {
  const date = "2026-12-03T00:00:00.000Z";
  const shapes = [];
  for (const [size, tasks, notes, sessions] of [["small",12,4,0],["medium",1000,250,1000],["large",10000,1000,10000]]) {
    const taskRows = Array.from({ length:tasks }, (_,i) => ({
      _id:i.toString(16).padStart(24,"0"), userId:"synthetic-owner", title:"Synthetic task "+i,
      subjectId:i%5===0?null:"0123456789abcdef01234567", subjectName:i%5===0?"":"Synthetic subject",
      priority:"medium", dueDate:i%5===0?null:date, dueTime:"", completed:i%3===0,
      completedAt:i%3===0?date:null, firstCompletedAt:i%3===0?date:null, scoredPriority:i%3===0?"medium":null,
      ...(i%10===0?{examPlan:{planId:"synthetic",name:"exam",examDate:"2026-12-15",dailyMinutes:60,topic:i%10,item:i%60,kind:"learn",minutes:30}}:{}),
      createdAt:date, updatedAt:date, __v:0,
    }));
    const sessionRows = Array.from({ length:sessions }, (_,i) => ({
      _id:i.toString(16).padStart(24,"0"), userId:"synthetic-owner", subjectId:"0123456789abcdef01234567",
      subjectName:"Synthetic subject", plannedMinutes:25, durationSeconds:1500, verified:true,
      startedAt:date, endedAt:date, createdAt:date, updatedAt:date, __v:0,
    }));
    const noteRows = Array.from({ length:notes }, (_,i) => ({
      _id:i.toString(16).padStart(24,"0"), userId:"synthetic-owner", title:"Synthetic note "+i,
      subjectId:null, subjectName:"", pinned:i%7===0,
      content:"Synthetic notes for a repeatable private-data fixture. ".repeat(85)+i,
      createdAt:date, updatedAt:date, __v:0,
    }));
    for (const [shape,rows] of [["tasks",taskRows],["sessions",sessionRows],["notes",noteRows]]) {
      shapes.push({ size,shape,rows:JSON.parse(JSON.stringify(rows)) });
    }
  }
  return shapes;
}

export function runCopyBenchmark(copyParsedJson) {
  const report = [];
  const median = values => [...values].sort((a,b)=>a-b)[3];
  for (const {size,shape,rows} of workloads()) {
    const iterations = size==="small"?1000:size==="medium"?30:5;
    const times = { baseline:[],candidate:[] };
    const variants = [["baseline",structuredClone],["candidate",copyParsedJson]];
    const expected = JSON.stringify(rows);
    for (const [,fn] of variants) {
      const result=fn(rows);
      if (JSON.stringify(result)!==expected || result===rows ||
          (rows.length && result[0]===rows[0])) throw Error("Copy parity or independence failed");
      if (shape==="tasks" && rows.length && result[0].examPlan===rows[0].examPlan) throw Error("Shared nested object");
    }
    for (let i=0;i<7;i++) {
      for (const [name,fn] of i%2?[...variants].reverse():variants) {
        const start=performance.now();
        let checksum=0;
        for (let j=0;j<iterations;j++) {
          const result=fn(rows);
          checksum+=result.length;
        }
        const ms=(performance.now()-start)/iterations;
        if (checksum!==rows.length*iterations || !Number.isFinite(ms) || ms<0) throw Error("Invalid sample");
        times[name].push(ms);
      }
    }
    report.push({ size,shape,rows:rows.length,iterations,jsonBytes:new TextEncoder().encode(expected).length,
      baselineMs:median(times.baseline),candidateMs:median(times.candidate),samples:times });
  }
  return report;
}
