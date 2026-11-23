/* An embedding diagnostic is explicit, uses saved settings, and never retries. */
(() => {
  const button=document.querySelector('[data-embedding-probe]');
  const result=document.querySelector('[data-embedding-probe-result]');
  if(!button||!result)return;
  let key=null,finished=false;
  function show(label,value){const line=document.createElement('p');line.textContent=label+': '+value;result.append(line);}
  button.addEventListener('click',async()=>{
    if(button.disabled)return;
    if(!key||finished){key=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');finished=false;}
    button.disabled=true;result.replaceChildren();
    show('连接测试 / Connection test','使用已保存配置，正在等待结果 / Using saved settings; awaiting result');
    const control=new AbortController(),timeout=setTimeout(()=>control.abort(),45000);
    try{
      const response=await fetch('/api/settings/embedding-probe',{method:'POST',credentials:'same-origin',signal:control.signal,
        headers:{'Content-Type':'application/json','X-CSRFToken':document.querySelector('[name=csrfmiddlewaretoken]')?.value||''},
        body:JSON.stringify({idempotencyKey:key})});
      const payload=await response.json();
      result.replaceChildren();
      const probe=payload.probe;
      if(!response.ok||!probe){finished=payload.code==='EMBEDDING_PROBE_REQUEST_CHANGED';show('无法完成测试 / Test unavailable',payload.error?.message||payload.error||payload.code||response.status);return;}
      finished=['response','failed'].includes(probe.status);
      show('状态 / Status',probe.status==='response'?'连接成功 / Connected':probe.status==='failed'?'调用失败 / Failed':'结果未知，禁止自动重试 / Outcome unknown; no automatic retry');
      if(probe.replayed)show('记录 / Record','读取此前的测试结果 / Replayed saved result');
      show('向量维度 / Dimensions',probe.dimensions??'—');
      show('输入 token / Input tokens',probe.usage?.prompt_tokens??'未知 / Unknown');
      show('总 token / Total tokens',probe.usage?.total_tokens??'未知 / Unknown');
      show('耗时（毫秒） / Duration (ms)',probe.duration_ms??'未知 / Unknown');
      show('费用（美元） / Cost (USD)',probe.estimated_cost_usd??'未知，不按零计 / Unknown, not zero');
      if(probe.error_code)show('诊断 / Diagnostic',probe.error_code);
    }catch(_){result.replaceChildren();show('结果未知 / Outcome unknown','连接中断；可核对同一请求的已保存结果，不会自动发起新调用。 / Connection interrupted. Check this request’s saved result; no new call is issued automatically.');}
    finally{clearTimeout(timeout);button.disabled=false;button.textContent=finished?'再次测试（新调用） / Test again (new call)':'核对上次测试结果 / Check saved test result';}
  });
})();
