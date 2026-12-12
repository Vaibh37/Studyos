// Dependency-free, fail-closed merge queue. Never executes candidate code.
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
const OWNER = 158248067;
const SHA = /^[a-f0-9]{40}$/;

function parseLedger(comments) {
  const queue = new Map();
  // Delegation is off until the owner grants it in the coordination ledger.
  // A revoked grant cannot be reused by a previously queued ready entry.
  let grant = null, nativeGrant = null, paused = false;
  const cancelled = new Set();
  const clearDelegated = () => {
    for (const [n, request] of queue) if (request.delegated) queue.delete(n);
  };
  for (const comment of [...comments].sort((a,b) => a.id-b.id)) {
    if (comment.user?.id !== OWNER || comment.user?.type !== "User" ||
        !Number.isSafeInteger(comment.id) || comment.id <= 0) continue;
    for (const line of String(comment.body || "").split(/\r?\n/)) {
      if (line === "/merge-queue pause") { paused = true; continue; }
      if (line === "/merge-queue resume") { paused = false; continue; }
      if (line === "/merge-queue delegate enable") {
        if (grant === null) grant = comment.id;
        continue;
      }
      if (line === "/merge-queue delegate disable") {
        grant = null;
        nativeGrant = null;
        clearDelegated();
        continue;
      }
      if (line === "/merge-queue native enable") {
        if (grant !== null && nativeGrant === null) nativeGrant = comment.id;
        continue;
      }
      if (line === "/merge-queue native disable") {
        nativeGrant = null;
        continue;
      }
      const add = line.match(/^\/merge-queue ([1-9]\d{0,8}) ([a-f0-9]{40})( ci-only)?$/);
      const ready = line.match(/^\/merge-queue ready ([1-9]\d{0,8}) ([a-f0-9]{40})$/);
      const cancel = line.match(/^\/merge-queue cancel ([1-9]\d{0,8})$/);
      if (cancel) {
        const n = Number(cancel[1]);
        queue.delete(n);
        cancelled.add(n);
      }
      if (add) {
        const n = Number(add[1]);
        cancelled.delete(n);
        queue.delete(n);
        queue.set(n, { n, sha: add[2], ciOnly: Boolean(add[3]), approval: comment.id });
      }
      if (ready && grant !== null) {
        const n = Number(ready[1]);
        // A readiness report must not overwrite a manual owner approval.
        if (queue.has(n) && !queue.get(n).delegated) continue;
        cancelled.delete(n);
        queue.delete(n);
        queue.set(n, { n, sha: ready[2], ciOnly: false, approval: comment.id, delegated: true, grant });
      }
    }
  }
  return { requests: [...queue.values()], grant, nativeGrant, cancelled, paused };
}
function parseQueue(comments) { return parseLedger(comments).requests; }

function treeMap(data) {
  if (data.truncated !== false || !Array.isArray(data.tree)) throw Error("Incomplete Git tree");
  const map = new Map();
  for (const entry of data.tree) {
    if (entry.type === "tree") continue;
    if (typeof entry.path !== "string" || !SHA.test(entry.sha) || typeof entry.mode !== "string" || map.has(entry.path)) throw Error("Invalid Git tree");
    map.set(entry.path, [entry.type,entry.mode,entry.sha].join(":"));
  }
  return map;
}

function delta(before, after) {
  return [...new Set([...before.keys(),...after.keys()])].sort().flatMap(path => {
    const old = before.get(path) ?? null, next = after.get(path) ?? null;
    return old === next ? [] : [[path,old,next]];
  });
}

function sameDelta(a,b) { return JSON.stringify(a) === JSON.stringify(b); }

function safeScope(changes) {
  return changes.length > 0 && changes.length <= 100 && changes.every(([p,a,b]) =>
    !/^(?:\.github\/|\.git(?:\/|$|attributes$|modules$)|AGENTS\.md$|ops\/merge-queue|docs\/MERGE-QUEUE\.md$|client\/vercel\.json$)/.test(p)
    && [a,b].every(x=>x===null || /^blob:100(?:644|755):[a-f0-9]{40}$/.test(x)));
}

// The standing delegation is intentionally narrower than manual approvals.
const delegatedRuntime = /^(?:client\/src\/pages\/(?:Notes|Focus|Tasks)\.jsx|client\/src\/styles\/(?:notes-phase2|focus-v2|tasks-v2)\.css|client\/src\/services\/(?:noteLibrary|taskLibrary)\.js)$/;
const delegatedTests = /^client\/tests\/(?:noteLibrary|taskLibrary|focusHistory)\.test\.mjs$/;
const delegatedEvidence = /^ops\/(?:e2e\/run|performance\/(?:route-probe|compare-task-render))\.mjs$/;
function delegatedScope(changes) {
  if (!safeScope(changes) || changes.length > 12) return false;
  const hasRuntime = changes.some(([p]) => delegatedRuntime.test(p));
  return hasRuntime && changes.every(([p,old,next]) =>
    // Only ordinary non-executable source additions/edits. No file removal,
    // mode changes, config, new privileged workflows, auth or backend scope.
    next !== null && /^blob:100644:[a-f0-9]{40}$/.test(next) &&
    (old === null || /^blob:100644:[a-f0-9]{40}$/.test(old)) &&
    (delegatedRuntime.test(p) || delegatedTests.test(p) || delegatedEvidence.test(p)));
}
// Opt-in automatic admission is deliberately documentation-only. No hosted
// behavior attestation is inferred for a runtime PR from a green build.
const nativeDocs = /^(?:README\.md|docs\/(?:USER-GUIDE|KEYBOARD-SHORTCUTS|FAQ)\.md)$/;
function nativeScope(changes) {
  return safeScope(changes) && changes.length <= 4 && changes.every(([p,old,next]) =>
    nativeDocs.test(p) && next !== null && /^blob:100644:[a-f0-9]{40}$/.test(next) &&
    (old === null || /^blob:100644:[a-f0-9]{40}$/.test(old)));
}
function nativeRequest(pr, ledger, repo) {
  if (ledger.grant === null || ledger.nativeGrant === null ||
      ledger.cancelled.has(pr.number) || ledger.requests.some(r=>r.n===pr.number) ||
      !eligible(pr,pr.number,repo) || pr.user?.id !== OWNER || pr.user?.type !== "User" ||
      !/^auto-merge\/docs\/[a-zA-Z0-9][a-zA-Z0-9/_-]{0,100}$/.test(pr.head.ref)) return null;
  return {n:pr.number,sha:pr.head.sha,ciOnly:false,delegated:true,native:true,
    grant:ledger.grant,nativeGrant:ledger.nativeGrant};
}
function authorizedCandidate(pr, request) {
  return !request.delegated || (pr.user?.id === OWNER && pr.user?.type === "User");
}

function canRefresh(changes, mainTree) {
  return changes.every(([p,old,next]) => (mainTree.get(p) ?? null) === old &&
    (!next || ![...mainTree.keys()].some(k=>k!==p&&(k.startsWith(p+"/")||p.startsWith(k+"/")))));
}

function previewExempt(pr, approval, changes) {
  // The owner explicitly attests that these files need no hosted frontend
  // preview. Reject frontend, workflows, package/config and auth-flow changes.
  return approval.ciOnly && pr.head.ref.startsWith("ci-only/") &&
    changes.every(([p]) => /^(?:docs\/.+\.md$|server\/tests\/.+\.test\.js$|server\/utils\/(?:socketRateLimiter|literalSearch)\.js$|client\/tests\/.+\.test\.mjs$|ops\/[^/]+\.test\.mjs$)/.test(p));
}

function previewGate(combined, exempt) {
  const vercel = combined.statuses?.find(s => s.context === "Vercel");
  if (!vercel) return exempt ? "success" : "pending";
  if (vercel.state === "success") return "success";
  if (vercel.state === "pending") return "pending";
  if (exempt && vercel.state === "failure" &&
      typeof vercel.target_url === "string" &&
      /^https:\/\/vercel\.com\/[^?#]+[?&]upgradeToPro=build-rate-limit(?:&|$)/.test(vercel.target_url)) return "success";
  return "failed";
}

function eligible(pr, n, repo) {
  return pr.number === n && pr.state === "open" && !pr.merged && pr.draft === false &&
    pr.base?.ref === "main" && pr.base?.repo?.full_name?.toLowerCase() === repo.toLowerCase() &&
    pr.head?.repo?.full_name?.toLowerCase() === repo.toLowerCase() &&
    pr.head.ref !== "main" && SHA.test(pr.head.sha) && SHA.test(pr.base.sha);
}

// Audited through the owner-authorized API on 2026-12-08: no bypass actors.
const RULESET_ID = 28539155;
const AUDITED_RULESET_REVISION = Date.parse("2026-12-02T04:40:11.326Z");
function verifyRules(rules) {
  // GitHub omits bypass_actors for tokens without ruleset write access.
  // A restricted token may rely only on this independently audited revision.
  // Any edit requires a fresh owner audit and an ordinary reviewed code change.
  if (!rules || rules.id !== RULESET_ID || rules.source_type !== "Repository" ||
      rules.source !== "Vaibh37/Studyos" ||
      Date.parse(rules.updated_at) !== AUDITED_RULESET_REVISION ||
      (Object.hasOwn(rules,"bypass_actors") &&
        (!Array.isArray(rules.bypass_actors) || rules.bypass_actors.length !== 0)) ||
      (Object.hasOwn(rules,"current_user_can_bypass") && rules.current_user_can_bypass !== "never") ||
      !Array.isArray(rules.rules)) return false;
  const rule = rules.rules.find(x=>x.type==="required_status_checks")?.parameters;
  const contexts = new Map((rule?.required_status_checks||[]).map(x=>[x.context,x.integration_id]));
  const scope = rules.conditions?.ref_name;
  return rules.enforcement==="active" && rules.target==="branch" &&
    Array.isArray(scope?.include) && scope.include.length===1 && scope.include[0]==="~DEFAULT_BRANCH" &&
    Array.isArray(scope.exclude) && scope.exclude.length===0 &&
    rules.rules.some(x=>x.type==="pull_request" && x.parameters?.allowed_merge_methods?.includes("merge")) &&
    rules.rules.some(x=>x.type==="non_fast_forward") &&
    rules.rules.some(x=>x.type==="deletion") &&
    rule?.strict_required_status_checks_policy===true &&
    rule?.do_not_enforce_on_create===false &&
    contexts.get("security-checks")===15368 && contexts.get("browser-journeys")===15368;
}

function selectRun(data, pr, repo, base) {
  if (!Array.isArray(data.workflow_runs)) throw Error("Incomplete workflow response");
  const matching=data.workflow_runs.filter(r=>r.event==="pull_request" && r.head_sha===pr.head.sha &&
    r.head_repository?.full_name?.toLowerCase()===repo.toLowerCase() &&
    r.pull_requests?.some(p=>p.number===pr.number && p.head?.sha===pr.head.sha && (!base||p.base?.sha===base)));
  if (matching.some(r=>!Number.isSafeInteger(r.id)||r.id<=0)) throw Error("Invalid matching workflow run ID");
  // Do not trust response order or select a historical success over a newer run.
  return matching.sort((a,b)=>b.id-a.id||(b.run_attempt||0)-(a.run_attempt||0))[0];
}

function jobGate(run, data, required) {
  if (!run || run.status!=="completed") return "pending";
  if (run.conclusion!=="success") return "failed";
  if (!Array.isArray(data?.jobs) || !Number.isSafeInteger(data.total_count) ||
      data.total_count!==data.jobs.length) return "pending";
  return required.every(name=>{
    const matches=data.jobs.filter(j=>j.name===name);
    return matches.length===1&&matches[0].status==="completed"&&matches[0].conclusion==="success";
  }) ? "success" : "failed";
}

async function exactProof(api, main, head, approved) {
  const cache = new Map();
  const get = path => {
    if (!cache.has(path)) cache.set(path,api(path));
    return cache.get(path);
  };
  const commit = s=>get("git/commits/"+s);
  const compare = s=>get("compare/"+main+"..."+s+"?per_page=1");
  const tree = async s=>treeMap(await get("git/trees/"+(await commit(s)).tree.sha+"?recursive=1"));
  const [original,current,mainTree] = await Promise.all([compare(approved),compare(head),tree(main)]);
  if (!SHA.test(original.merge_base_commit?.sha)||!SHA.test(current.merge_base_commit?.sha)||
      !Number.isInteger(current.behind_by)||current.behind_by<0) throw Error("Incomplete ancestry response");
  // Only first-parent chains of ordinary base merges can carry an approval
  // forward. Never accept new authored commits merely because a label remains.
  let cursor=head, depth=0;
  while (cursor!==approved) {
    if (++depth>16) return {blocked:"approval ancestry exceeds bound"};
    const c=await commit(cursor), parents=c.parents?.map(x=>x.sha);
    if (parents?.length!==2||!parents.every(s=>SHA.test(s))) return {blocked:"head changed after approval"};
    const baseParent=await compare(parents[1]);
    if (baseParent.merge_base_commit?.sha!==parents[1]) return {blocked:"unapproved merge parent"};
    cursor=parents[0];
  }
  const [ob,ot,cb,ct]=await Promise.all([tree(original.merge_base_commit.sha),tree(approved),tree(current.merge_base_commit.sha),tree(head)]);
  const changes=delta(ob,ot);
  if (!safeScope(changes)||!sameDelta(changes,delta(cb,ct))) return {blocked:"reviewed file delta changed or requires manual review"};
  if (current.behind_by>0&&!canRefresh(changes,mainTree)) return {blocked:"overlap with main; resolve and reapprove"};
  if (current.behind_by===0&&current.merge_base_commit.sha!==main) return {blocked:"main ancestry inconsistent"};
  return {changes,behind:current.behind_by};
}

async function readLedger(api) {
  const comments=[];
  for (let page=1;page<=30;page++) {
    const batch=await api("issues/217/comments?per_page=100&page="+page);
    if (!Array.isArray(batch)) throw Error("Invalid queue ledger");
    comments.push(...batch);
    if (batch.length<100) return parseLedger(comments);
  }
  throw Error("Queue ledger exceeds pagination bound; archive manually");
}

async function approvals(api) { return (await readLedger(api)).requests; }

async function requiredEvidence(api, pr, repo, base, allowLegacyRefresh = false) {
  const definitions=[
    ["ip-ban-security-checks.yml",["backend-security","frontend-security","security-checks"]],
    ["browser-e2e.yml",["guest-ui-chaos / browser-shard","guest-study / browser-shard","documents-offline / browser-shard","authenticated-private / browser-shard","authenticated-focus / browser-shard","authenticated-social / browser-shard","browser-journeys"]]
  ];
  const result=await Promise.all(definitions.map(async ([file,names])=>{
    const data=await api("actions/workflows/"+file+"/runs?event=pull_request&head_sha="+pr.head.sha+"&per_page=20");
    const run=selectRun(data,pr,repo,base);
    const evidence={workflow:file,runId:run?.id??null,attempt:run?.run_attempt??null};
    if (!run||run.status!=="completed") return {...evidence,state:"pending"};
    if (run.conclusion!=="success") return {...evidence,state:"failed"};
    const jobs=await api("actions/runs/"+run.id+"/jobs?filter=latest&per_page=100");
    const current = jobGate(run,jobs,names);
    // Pre-six-shard branches may be refreshed if their old required suites
    // succeeded. Never use a legacy result to authorize a merge.
    if (current === "failed" && allowLegacyRefresh && !base &&
        file === "browser-e2e.yml") {
      return {...evidence,state:jobGate(run,jobs,["authenticated / browser-shard","guest-and-chaos / browser-shard","browser-journeys"])};
    }
    return {...evidence,state:current};
  }));
  const states=result.map(x=>x.state);
  return {state:states.includes("failed")?"failed":states.every(x=>x==="success")?"success":"pending",runs:result};
}
async function checks(api,pr,repo,base,allowLegacyRefresh=false) {
  return (await requiredEvidence(api,pr,repo,base,allowLegacyRefresh)).state;
}

async function additionalChecks(api, head) {
  const data=await api("commits/"+head+"/check-runs?filter=latest&per_page=100");
  if (!Array.isArray(data.check_runs)||!Number.isSafeInteger(data.total_count)||
      data.total_count!==data.check_runs.length) return "pending";
  if (data.check_runs.some(c=>c.status==="completed"&&!["success","neutral","skipped"].includes(c.conclusion))) return "failed";
  if (data.check_runs.some(c=>c.status!=="completed")) return "pending";
  return "success";
}

async function openNumbers(api) {
  const numbers=new Set();
  for (let page=1;page<=10;page++) {
    const batch=await api("pulls?state=open&base=main&per_page=100&page="+page);
    if (!Array.isArray(batch)) throw Error("Invalid open PR list");
    for (const pr of batch) if (Number.isSafeInteger(pr.number)) numbers.add(pr.number);
    if (batch.length<100) return numbers;
  }
  throw Error("Open PR pagination bound reached");
}

function completeStatuses(combined) {
  if (!Array.isArray(combined.statuses)||!Number.isSafeInteger(combined.total_count)||
      combined.total_count!==combined.statuses.length) return false;
  const names=combined.statuses.map(s=>s.context);
  return names.every(n=>typeof n==="string"&&n.length>0)&&new Set(names).size===names.length;
}
function otherStatusGate(combined) {
  if (!completeStatuses(combined)) return "pending";
  const other=combined.statuses.filter(s=>s.context!=="Vercel");
  if (other.some(s=>["failure","error"].includes(s.state))) return "failed";
  return other.every(s=>s.state==="success")?"success":"pending";
}

// Review comments are not executed or printed. Only GitHub's review states
// and outstanding review requests are considered; an approval on an older
// commit is never used as positive release evidence.
function reviewState(reviews) {
  if (!Array.isArray(reviews)) return "pending";
  const decisive=new Map();
  for (const review of [...reviews].sort((a,b)=>a.id-b.id)) {
    if(!Number.isSafeInteger(review.id)||review.id<=0||
       !Number.isSafeInteger(review.user?.id)||review.user.id<=0) return "pending";
    if(["APPROVED","CHANGES_REQUESTED","DISMISSED"].includes(review.state)) decisive.set(review.user.id,review.state);
    else if(!["COMMENTED","PENDING"].includes(review.state)) return "pending";
  }
  return [...decisive.values()].includes("CHANGES_REQUESTED")?"failed":"success";
}
async function reviewGate(api,pr) {
  if(!Array.isArray(pr.requested_reviewers)||!Array.isArray(pr.requested_teams)) return "pending";
  if(pr.requested_reviewers.length||pr.requested_teams.length) return "pending";
  const reviews=[];
  for(let page=1;page<=5;page++) {
    const batch=await api("pulls/"+pr.number+"/reviews?per_page=100&page="+page);
    if(!Array.isArray(batch)||batch.length>100) return "pending";
    reviews.push(...batch);
    if(batch.length<100) {
      if(new Set(reviews.map(r=>r.id)).size!==reviews.length) return "pending";
      return reviewState(reviews);
    }
  }
  return "pending";
}

async function releaseEvidence(api,pr,repo,main,request,proof) {
  const [required,combined,extra,review]=await Promise.all([
    requiredEvidence(api,pr,repo,main),
    api("commits/"+pr.head.sha+"/status?per_page=100"),
    additionalChecks(api,pr.head.sha),
    reviewGate(api,pr)
  ]);
  if (combined.sha!==pr.head.sha) throw Error("Status SHA mismatch");
  const preview=completeStatuses(combined)?previewGate(combined,previewExempt(pr,request,proof.changes)):"pending";
  const statuses=otherStatusGate(combined);
  const gates={required:required.state,preview,extra,statuses,review};
  const states=Object.values(gates);
  return {state:states.includes("failed")?"failed":states.every(x=>x==="success")?"success":"pending",gates,runs:required.runs};
}
async function releaseGate(api,pr,repo,main,request,proof) {
  return (await releaseEvidence(api,pr,repo,main,request,proof)).state;
}
function receipt(pr,main,request,proof,evidence) {
  return {schema:1,pr:pr.number,head:pr.head.sha,base:main,
    lane:request.native?"native-docs":request.delegated?"delegated":"manual",
    authority:request.approval??request.nativeGrant??null,
    deltaSha256:createHash("sha256").update(JSON.stringify(proof.changes)).digest("hex"),
    files:proof.changes.length,gates:evidence.gates,runs:evidence.runs};
}

async function planCandidate(api,read,pr,request,repo,main) {
  const blocked=reason=>({state:"blocked",reason});
  const pending=reason=>({state:"pending",reason});
  if (!eligible(pr,request.n,repo)||!authorizedCandidate(pr,request)) return blocked("not eligible or already closed");
  if (pr.base.sha!==main) {
    const reportedBase=await read("compare/"+main+"..."+pr.base.sha+"?per_page=1");
    if (reportedBase.merge_base_commit?.sha!==pr.base.sha) return blocked("reported base is not an ancestor of current main");
  }
  if (pr.mergeable===null) return pending("mergeability computing");
  if (!pr.mergeable) return blocked("conflict");
  const proof=await exactProof(read,main,pr.head.sha,request.sha);
  if (proof.blocked) return blocked(proof.blocked);
  if (request.native ? !nativeScope(proof.changes) : request.delegated && !delegatedScope(proof.changes)) {
    return blocked("outside authorized scope; manual review required");
  }
  if (request.ciOnly&&!previewExempt(pr,request,proof.changes)) return blocked("preview exemption not permitted");
  if (proof.behind) {
    const [gate,review]=await Promise.all([checks(api,pr,repo,null,true),reviewGate(api,pr)]);
    if (gate==="failed"||review==="failed") return blocked("failed CI or requested changes; fix and revalidate");
    if (gate!=="success"||review!=="success") return pending("stale candidate still validating or awaiting review");
    return {state:"sync",reason:"safe unchanged delta behind main",proof};
  }
  const evidence=await releaseEvidence(api,pr,repo,main,request,proof);
  const incomplete=Object.entries(evidence.gates).filter(([,v])=>v!=="success").map(([k,v])=>k+"="+v).join(", ");
  const audit=receipt(pr,main,request,proof,evidence);
  if (evidence.state==="failed") return {...blocked("release gate: "+incomplete),audit};
  if (evidence.state!=="success") return {...pending("release gate: "+incomplete),audit};
  if (!["clean","unstable"].includes(pr.mergeable_state)) return {...pending("GitHub merge requirements still pending"),audit};
  return {state:"merge",reason:"all exact-head gates passed",proof,audit};
}

function sameRequest(a,b) { return JSON.stringify(a)===JSON.stringify(b); }
function stillAuthorized(ledger,pr,request,repo) {
  if(ledger.paused) return false;
  if (request.native) return sameRequest(nativeRequest(pr,ledger,repo),request);
  return ledger.requests.some(x=>sameRequest(x,request));
}

async function tick(api, repo, apply, log, options={}) {
  const [ledger,open,ref,rules]=await Promise.all([readLedger(api),openNumbers(api),api("git/ref/heads/main"),api("rulesets/28539155")]);
  const main=ref.object?.sha;
  if (!SHA.test(main)||!verifyRules(rules)) throw Error("Strict main ruleset not verified; no writes");
  // The privileged runner uses trusted code from its triggering main commit.
  // If another merge advanced main, a fresh main-push event must take over.
  if (options.trustedMain && options.trustedMain!==main) {
    log("Trusted worker snapshot is stale; defer to current-main event");
    return "waiting";
  }
  if(ledger.paused) {log("Queue paused by owner ledger; no writes");return "waiting";}
  const requests=ledger.requests.filter(request=>open.has(request.n));
  if (requests.length>100) throw Error("Too many active queue requests");
  const prs=new Map();
  const getPr=async n=>{
    if(!prs.has(n)) prs.set(n,await api("pulls/"+n));
    return prs.get(n);
  };
  // Bounded native discovery, no candidate checkout and no new write scope.
  // Manual/delegated ledger entries always precede native docs discovery.
  if (ledger.grant!==null&&ledger.nativeGrant!==null) {
    if (open.size>100) throw Error("Too many open PRs for native discovery; no writes");
    for(const n of [...open].sort((a,b)=>a-b)) {
      if(requests.some(r=>r.n===n)||ledger.cancelled.has(n)) continue;
      const request=nativeRequest(await getPr(n),ledger,repo);
      if(request) requests.push(request);
    }
  }
  if (requests.length>100) throw Error("Too many active queue requests");
  // Reuse only immutable reads against the pinned main SHA.
  const cached=new Map();
  const read=path=>{
    if(!cached.has(path)) cached.set(path,api(path));
    return cached.get(path);
  };
  let selected=null, refresh=null, waiting=false;
  // Avoid head-of-line blocking: scan past pending/blocked entries to find
  // the first fully verified merge. Refresh at most one candidate only when
  // no current-head candidate is awaiting checks, conserving CI/preview quota.
  // Read-only planning is concurrent in bounded batches; selection stays in
  // ledger order, and no worker in this batch can perform a mutation.
  for(let start=0;start<requests.length&&!selected;start+=3) {
    const batch=await Promise.all(requests.slice(start,start+3).map(async request=>{
      const pr=await getPr(request.n);
      return {pr,request,plan:await planCandidate(api,read,pr,request,repo,main)};
    }));
    for(const candidate of batch) {
      const {request,plan}=candidate;
      log("#"+request.n+" "+plan.state+": "+plan.reason);
      if(plan.audit) log("EVIDENCE "+JSON.stringify(plan.audit));
      if(plan.state==="pending") waiting=true;
      if(plan.state==="sync"&&!refresh) refresh=candidate;
      if(plan.state==="merge"&&!selected) selected=candidate;
    }
  }
  if (!selected) {
    if (waiting) {
      log("No merge-ready candidate; current validation pending, defer branch refresh");
      return "waiting";
    }
    selected=refresh;
  }
  if (!selected) { log("No eligible approved requests"); return "idle"; }
  const {pr,request,plan}=selected;
  const action=plan.state;
  if (!apply) {log("Dry run: would "+action+" #"+request.n+" at "+pr.head.sha);return action;}
  // Recheck exact-head release evidence immediately before the final authority
  // read. A changed check, status, or Vercel result never becomes a merge.
  if(action==="merge") {
    const evidence=await releaseEvidence(api,pr,repo,main,request,plan.proof);
    if(evidence.state!=="success") {
      log("#"+request.n+" release evidence changed; no write");return "waiting";
    }
    log("FINAL_EVIDENCE "+JSON.stringify(receipt(pr,main,request,plan.proof,evidence)));
  } else if(await reviewGate(api,pr)!=="success"||await checks(api,pr,repo,null,true)!=="success") {
    log("#"+request.n+" synchronization evidence changed; no write");return "waiting";
  }
  const [fresh,base,latest,latestRules]=await Promise.all([
    api("pulls/"+request.n),api("git/ref/heads/main"),readLedger(api),api("rulesets/28539155")
  ]);
  if (!eligible(fresh,request.n,repo)||!authorizedCandidate(fresh,request)||fresh.mergeable!==true||fresh.head.sha!==pr.head.sha||
      (fresh.base.sha!==main&&fresh.base.sha!==pr.base.sha)||
      base.object?.sha!==main||!verifyRules(latestRules)||!stillAuthorized(latest,fresh,request,repo)||
      !Array.isArray(fresh.requested_reviewers)||fresh.requested_reviewers.length!==0||
      !Array.isArray(fresh.requested_teams)||fresh.requested_teams.length!==0||
      (action==="merge"&&!["clean","unstable"].includes(fresh.mergeable_state))) {
    log("Candidate, approval or base changed; no write");return "waiting";
  }
  if (action==="sync") {
    await api("pulls/"+request.n+"/update-branch",{method:"PUT",body:{expected_head_sha:pr.head.sha},expected:202});
    log("#"+request.n+" synchronization accepted; await new head and fresh CI");
    return "waiting";
  }
  const merged=await api("pulls/"+request.n+"/merge",{method:"PUT",body:{sha:pr.head.sha,merge_method:"merge"}});
  if (merged.merged!==true||!SHA.test(merged.sha)) throw Error("Merge was not confirmed");
  const terminal=await api("pulls/"+request.n);
  if (terminal.merged!==true||terminal.state!=="closed"||terminal.merge_commit_sha!==merged.sha) throw Error("Uncertain merge; reconcile on next event");
  log("#"+request.n+" merged "+merged.sha+"; deployment remains unverified");
  return "merged";
}

async function queue(api,repo,apply,log,options={}) {
  for(let i=0;i<3;i++) {
    const result=await tick(api,repo,apply,log,options);
    if(result!=="merged") return result;
    // In production each new main commit gets a fresh trusted worker snapshot.
    if(options.trustedMain) return "handoff";
  }
  return "handoff";
}

// A reconcile has a bounded request/deadline budget. Retry only safe GETs
// after a short transient transport/server failure; never retry an ambiguous
// update/merge, rate-limited request, authorization failure or conflict.
function githubApi(repo,token,{fetcher=fetch,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),now=Date.now,maxRequests=400,timeoutMs=210000}={}) {
  const deadline=now()+timeoutMs;
  let count=0;
  return async(path,options={})=>{
    const method=options.method||"GET";
    const attempts=method==="GET"?2:1;
    for(let attempt=0;attempt<attempts;attempt++) {
      if(++count>maxRequests||now()>=deadline) throw Error("Queue API budget exhausted; reconcile on next event");
      let response;
      try {
        response=await fetcher("https://api.github.com/repos/"+repo+"/"+path,{
          method,redirect:"error",
          headers:{"Authorization":"Bearer "+token,"Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","Content-Type":"application/json"},
          body:options.body===undefined?undefined:JSON.stringify(options.body),
          signal:AbortSignal.timeout(Math.max(1,Math.min(15000,deadline-now())))
        });
      } catch {
        if(attempt+1<attempts){await sleep(350);continue;}
        throw Error(method==="GET"?"GitHub read transport failed; reconcile on next event":"GitHub write outcome uncertain; reconcile on next event");
      }
      if([502,503,504].includes(response.status)&&attempt+1<attempts) {await sleep(350);continue;}
      if(!response.ok||(options.expected&&response.status!==options.expected)) throw Error("GitHub API "+response.status+"; no automatic write retry");
      return response.json();
    }
    throw Error("Queue API attempt bound exceeded");
  };
}

async function mainEntry() {
  const repo=process.env.GITHUB_REPOSITORY, token=process.env.MERGE_QUEUE_TOKEN, apply=process.env.MERGE_QUEUE_APPLY==="true";
  if (repo?.toLowerCase()!=="vaibh37/studyos"||process.env.GITHUB_REF!=="refs/heads/main"||!token) throw Error("Untrusted repository/ref or missing token");
  if (process.env.MERGE_QUEUE_APP_TOKEN!=="true") throw Error("Queue verification requires the dedicated installation token");
  console.log(apply ? "StudyOS CI: apply approved entries" : "StudyOS CI: read-only installation-token verification");
  const trustedMain=process.env.GITHUB_SHA;
  if (!SHA.test(trustedMain||"")) throw Error("Missing trusted main snapshot");
  const events=[];
  const log=message=>{console.log(message);events.push(message);};
  try {
    const outcome=await queue(githubApi(repo,token),repo,apply,log,{trustedMain});
    log("Queue outcome: "+outcome);
  } finally {
    // Summary contains only internal decision strings, PR numbers and SHAs.
    if(process.env.GITHUB_STEP_SUMMARY) {
      const {appendFile}=await import("node:fs/promises");
      await appendFile(process.env.GITHUB_STEP_SUMMARY,
        "## StudyOS merge queue\n\n" + events.map(line=>"- "+line).join("\n") + "\n");
    }
  }
}

export { parseQueue, parseLedger, treeMap, delta, sameDelta, safeScope, delegatedScope, nativeScope, nativeRequest, authorizedCandidate, canRefresh, previewExempt, previewGate, eligible, verifyRules, selectRun, jobGate, exactProof, approvals, checks, additionalChecks, completeStatuses, otherStatusGate, reviewState, reviewGate, requiredEvidence, releaseEvidence, releaseGate, receipt, planCandidate, githubApi, tick, queue };
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mainEntry().catch(error => { console.error(error.message); process.exitCode=1; });
}
