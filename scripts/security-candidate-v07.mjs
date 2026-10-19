/** Thin, append-only CLI. No automatic stage chaining or research invocation. */
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {securityArguments,prepareSecurityCandidate,preflightSecurityCandidate,inspectSecurityCandidate,executeSecurityStage,sealSecurityCandidate} from './security-candidate-runtime-v07.mjs';
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const args=securityArguments(process.argv.slice(2));
    const result=args.stage==='prepare'?await prepareSecurityCandidate(args):args.stage==='preflight'?await preflightSecurityCandidate(args.candidate):args.stage==='check'?await inspectSecurityCandidate(args.candidate):args.stage==='seal'?await sealSecurityCandidate(args):await executeSecurityStage(args);
    console.log(JSON.stringify(result));
  }catch(error){console.error(JSON.stringify({error:String(error.message),code:error.code||null}));process.exitCode=1;}
}
