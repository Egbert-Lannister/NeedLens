/** Worker-only dotenv isolation. Credentials arrive solely in the pruned child
 * environment; Vite and generated Prisma clients may not reopen root files. */
const fs=require("node:fs"),path=require("node:path"),{fileURLToPath}=require("node:url");
function dotenv(file){try{const value=file instanceof URL?fileURLToPath(file):Buffer.isBuffer(file)?file.toString():String(file);return /^\.env(?:\.|$)/i.test(path.basename(value));}catch{return false;}}
const exists=fs.existsSync;
fs.existsSync=function(file){return dotenv(file)?false:exists.call(this,file);};
for(const api of ["readFileSync","readFile","openSync","open","createReadStream"]){
 const original=fs[api];fs[api]=function(file,...args){if(dotenv(file))throw Error("SAME_MATERIAL_DOTENV_READ_FORBIDDEN");return original.call(this,file,...args);};
}
for(const api of ["readFile","open"]){const original=fs.promises[api];fs.promises[api]=function(file,...args){if(dotenv(file))return Promise.reject(Error("SAME_MATERIAL_DOTENV_READ_FORBIDDEN"));return original.call(this,file,...args);};}
require("node:module").syncBuiltinESMExports();
