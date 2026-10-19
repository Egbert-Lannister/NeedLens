import path from "node:path";
import {fileURLToPath} from "node:url";
const scripts=path.dirname(fileURLToPath(import.meta.url));
export default {envDir:false,cacheDir:path.join(scripts,".vite-zhihu-probe-cache"),resolve:{alias:{"@":path.join(scripts,"../src")}},test:{environment:"node",include:[path.join(scripts,"zhihu-official-probe-v07.worker.test.ts").replaceAll("\\","/")],pool:"forks",maxWorkers:1,fileParallelism:false,testTimeout:90000}};
