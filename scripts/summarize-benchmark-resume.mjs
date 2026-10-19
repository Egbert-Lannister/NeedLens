/** Aggregate immutable arm results without turning execution success into acceptance. */
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const home=path.join(root,"prisma/backups/verification/bench-v07");
const option=name=>process.argv.find(a=>a.startsWith(`--${name}=`))?.slice(name.length+3);
const v3=option("v3")||"resume-v3-20260929-r1";
const baseline=option("baseline")||"resume-baselines-20260929-r1";
const consumer=option("consumer")||"resume-consumer-v2-20260929-r1";
const sparseLegacy=option("sparse-legacy");
const label=option("label")||"resume-20260929";
for(const value of [v3,baseline,consumer,label,...(sparseLegacy?[sparseLegacy]:[])])if(!/^[\w-]+$/.test(value))throw Error("Invalid batch/label");
const read=async file=>JSON.parse(await readFile(file,"utf8"));
const cases=["consumer","developer","specific","sparse"];
const rows=[];const manifests={};
for(const caseId of cases)for(const engine of [1,2,3]){
  const batch=engine===1&&caseId==="sparse"&&sparseLegacy?sparseLegacy:engine===3?v3:caseId==="consumer"?engine===1?"acceptance-tavily-20260928-r1":consumer:baseline;
  manifests[batch]??=await read(path.join(home,batch,"manifest.json"));
  const directory=path.join(home,batch,`${caseId}-engine${engine}`);
  const storedMetrics=await read(path.join(directory,"metrics.json")).catch(()=>null);
  const matrix=await read(path.join(root,"docs/benchmark-v07",`${batch}.json`)).catch(()=>null);
  const finalArm=matrix?.results?.find(item=>item.caseId===caseId&&item.engine===engine);
  // The parent can detect a child failure after a research report was written.
  // Prefer that terminal process result over an earlier successful arm checkpoint.
  const metrics=finalArm?{...storedMetrics,...finalArm}:storedMetrics;
  const progress=metrics?null:await read(path.join(directory,"progress.json")).catch(()=>null);
  const reviewPath=metrics?.blindId?`reviews-20260929/blind-${metrics.blindId}.md`:null;
  const review=reviewPath?await readFile(path.join(root,"docs/benchmark-v07",reviewPath),"utf8").then(()=>reviewPath).catch(()=>null):null;
  rows.push({batch,caseId,engine,metrics,modelReview:review,progress:progress?.transitions?.at(-1)||null,status:metrics?.status|| (progress?"running":"not_started")});
}
const manifestList=Object.entries(manifests).map(([batch,value])=>({batch,configuration:value.configuration,credentialPresent:value.credentialPresent,baselineCommit:value.baselineCommit,sourceSnapshotBatch:value.sourceSnapshotBatch,currentSourceSha256:value.currentSourceSha256,parallelArms:value.parallelArms??1}));
const conditions=manifestList.map(m=>JSON.stringify([m.configuration,m.credentialPresent]));
const sha=value=>createHash("sha256").update(value).digest("hex");
async function sourceDigest(directory){
  const records=[];
  const walk=async relative=>{for(const entry of await readdir(path.join(directory,relative),{withFileTypes:true})){const file=path.join(relative,entry.name);if(entry.isDirectory())await walk(file);else records.push([file.replaceAll("\\","/"),sha(await readFile(path.join(directory,file)))]);}};
  await walk("src");return sha(JSON.stringify(records.sort((a,b)=>a[0].localeCompare(b[0]))));
}
const snapshotBatch=manifests[v3].sourceSnapshotBatch;
if(!snapshotBatch || !/^[\w-]+$/.test(snapshotBatch))throw Error("Missing or invalid frozen v3 snapshot identifier");
const snapshotHash=await sourceDigest(path.join(home,snapshotBatch,"current-source"));
const workingHash=await sourceDigest(root);
const result={checkedAt:new Date().toISOString(),kind:"execution_and_engineering_summary_not_human_acceptance",label,
  scope:v3==="resume-v3-20260929-r1"?"Eleven unfinished arms resumed; the prior completed consumer fixed-workflow arm is retained, not overwritten.":"Four repaired v3 arms are compared with retained fixed-workflow/v2 results. All earlier v3 failures remain in their original batches; this is a separate retest, not an overwrite.",
  sparseLegacyRetest:sparseLegacy?{batch:sparseLegacy,reason:"One independent full rerun after a transport failure; original failure retained, stochastic model behavior may differ."}:null,
  dateLimitation:"The retained consumer fixed-workflow arm ran on September 28; resumed arms ran on September 29. Public source changes and stochastic model behavior remain confounders, even with identical saved inputs/model/access configuration.",
  concurrencyLimitation:"Some batches run up to two independent arms concurrently. Shared host/API load can affect elapsed time and rate limits; timing differences alone are not evidence of engine speed improvement.",
  sameSavedModelAndAccessConfiguration:new Set(conditions).size===1,manifests:manifestList,
  sourceIntegrity:{snapshotBatch,snapshotHash,workingHash,snapshotMatchesManifest:snapshotHash===manifests[v3].currentSourceSha256,workingSourceUnchangedFromSnapshot:workingHash===snapshotHash},
  statuses:Object.fromEntries([...new Set(rows.map(r=>r.status))].map(status=>[status,rows.filter(r=>r.status===status).length])),
  humanReview:"not_performed",semanticReview:"Separate blind model review; execution and exact quote checks alone are not quality acceptance",results:rows};
result.executionComplete=rows.every(r=>r.metrics && ["completed_pending_semantic_review","failed_not_accepted","process_failed_or_interrupted"].includes(r.status));
result.usage={recordedModelCalls:rows.reduce((sum,r)=>sum+(r.metrics?.usage?.modelCalls||0),0),recordedTokens:rows.reduce((sum,r)=>sum+(r.metrics?.usage?.totalTokens||0),0),costUsd:null,note:"Recorded counters are partial: legacy does not supply equivalent usage. Missing prices or counters mean unknown, not zero. No extrapolated total cost."};
const directory=path.join(root,"docs/benchmark-v07");await mkdir(directory,{recursive:true});
await writeFile(path.join(directory,`${label}-summary.json`),JSON.stringify(result,null,2)+"\n");
const names={consumer:"消费产品",developer:"开发者工具",specific:"迁移问题",sparse:"稀缺证据"};
const safe=value=>String(value??"未知").replaceAll("|","/").replaceAll("\n"," ");
const lines=["# 余额恢复后的真实对照续跑","",`更新：${result.checkedAt}。只汇总实际记录，不把运行成功当作语义验收。`,"",result.scope,"",`模型及访问配置一致：${result.sameSavedModelAndAccessConfiguration?"是":"否，须检查 manifest 后再比较"}。旧消费案例来自前一日，存在时间与随机性差异。`,"",result.concurrencyLimitation,...(sparseLegacy?["",`稀缺证据旧流程采用一次独立网络失败复测 ${sparseLegacy}；原失败未覆盖，其他旧引擎没有为消除语义失败而重复刷跑。`]:[]),"", "| 案例 | 引擎 | 执行状态 | 材料条数 | 中/英 | 引文数/非原文数 | 耗时秒 |","|---|---|---|---:|---|---|---:|"];
for(const row of rows){const m=row.metrics;const c=m?.structuredCitationCheck;lines.push(`| ${names[row.caseId]} | ${row.engine===1?"固定工作流":row.engine===2?"0.6 Agent":"0.7 Agent"} | ${safe(row.status)} | ${m?.evidenceRecords??row.progress?.evidence??"—"} | ${m?.languageCoverage?`${m.languageCoverage.zh}/${m.languageCoverage.en}`:"—"} | ${c?.citations!==undefined?`${c.citations}/${c.nonExactQuotes}`:c?.legacyQuoteReviewRequired?"不支持逐条引用":"—"} | ${m?.elapsedMs?Math.round(m.elapsedMs/1000):"—"} |`);}
lines.push("",`执行矩阵是否全部结束：${result.executionComplete?"是（包括明确失败，不代表全部出报告或质量通过）":"否，仍有运行中或待执行案例"}。`,"","## 消耗与复核","",`引擎实际记录的模型调用合计 ${result.usage.recordedModelCalls} 次，tokens ${result.usage.recordedTokens.toLocaleString("en-US")}；这是已结束 arm 可观测部分，不含旧固定流程未记录的消耗。费用未知，不能把 knownCostUsd 的 0 当作免费。`,"");
for(const row of rows){if(row.modelReview)lines.push(`- ${names[row.caseId]} / engine ${row.engine}：[盲化模型复核](${row.modelReview})；不是人工验收。`);}
lines.push("",`冻结源码与执行 manifest 匹配：${result.sourceIntegrity.snapshotMatchesManifest?"是":"否"}；当前产品 src 与冻结版一致：${result.sourceIntegrity.workingSourceUnchangedFromSnapshot?"是":"否，须单独说明后续源码变更"}。源码 SHA-256：\`${snapshotHash}\`。`,"");
lines.push("","## 验收边界","","- 条数、语言标记和 URL 数都不等于相关性、独立来源或市场覆盖。","- 零引文不能因零引用错误判为通过；空结果、来源不可访问不证明需求不存在。","- 模型盲化复核与工程检查分别记录，不是用户人工验收。","- 费用或 token 未被该引擎记录时保持未知，不补零。","- 旧失败、跳过、冻结 manifest 和隔离数据库保留；未部署、提交或 push。","");
for(const row of rows.filter(r=>r.metrics?.failure))lines.push(`- ${names[row.caseId]} / engine ${row.engine}：${safe(row.metrics.failure)}`);
await writeFile(path.join(directory,`${label}-summary.md`),lines.join("\n")+"\n");
console.log(JSON.stringify({label,statuses:result.statuses,sameSavedModelAndAccessConfiguration:result.sameSavedModelAndAccessConfiguration}));
