/** Versioned transport boundary. Preserve HTTP status/body/retry controls exactly. */
import {assertClientTarget} from './continue-benchmark-v07.mjs';
import {assertNoSecrets,ensure} from './current-agent-acceptance-v07.mjs';
export {assertClientTarget};
/** Injectable boundary only for offline tests; not a replacement for production
 * planning, prompts, model retries, schema interpretation or decisions. */
export function bindRuntimeTransport(config,target,transport,onHttpFailure=()=>{},secrets=[],boundary=async()=>{throw Error('RUNTIME_BOUNDARY_REQUIRED');}){
  assertClientTarget(config,target);ensure(typeof transport==='function','RUNTIME_TRANSPORT_REQUIRED');
  config.client.fetch=async(input,init)=>{
    await boundary();assertClientTarget(config,target);const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
    ensure(url.href===`${target.endpoint}/chat/completions`,'RUNTIME_GATEWAY_ONLY');ensure(typeof init?.body==='string','RUNTIME_REQUEST_BODY_REQUIRED');assertNoSecrets(Buffer.from(init.body),secrets);ensure(JSON.parse(init.body).model===target.gatewayDeclaredModel,'RUNTIME_MODEL_CHANGED');
    const headers=new Headers(init.headers);headers.delete('content-length');
    const response=await transport(input,{...init,headers,redirect:'error'});if(!response.ok)onHttpFailure(response.status);
    // In particular, do NOT synthesize an error body or discard Retry-After,
    // x-should-retry, moderation/error codes, request IDs or transport failures.
    return response;
  };
  return config;
}
export function bindClientTransport(config,target,transport,onHttpFailure=()=>{},secrets=[]){
  return bindRuntimeTransport(config,target,transport,onHttpFailure,secrets,async()=>{
    const adapter=await import('./research-acceptance-runtime-adapter-v07.mjs');await adapter.verifyExecutionBoundary();
  });
}
