/** Explicit registrations only. JSON fixtures are offline inputs, never uploads. */
export const SECURITY_REGISTRATIONS = Object.freeze({
  'security-candidate-20261015-r4': Object.freeze({
    sourceSha256: 'c340e03c52cd597be0b75558aac77b3b0f70e656a2504152f8402e8b42d1d107',
    sourceDescription: 'Final v0.7 systemic remediation; compatibility only, not research quality',
    rootBaselinePassed: 1784, rootBaselineSkipped: 51,
  }),
});
const base='prisma/backups/verification/bench-v07/';
const groups=[
  ['current-production-20261015-r14/developer-engine3/2026-10-15T10-36-12-860Z-9f491c7a',[
    ['calls/000325.request.json','a5978537649b7d0af5fbcbc0a9c4b6c41bad929f89b58832810e834ba6742ab3'],
    ['calls/000325.response.raw.json','db6235749ccd20c954d781ce60fb5da6b6894aaf8ffa2e11f101a5c2aa062a1b'],
    ['calls/000326.response.raw.json','b54bf363baa28ac046aff41c2e72619dbd424dbafa60a15910edc8c5a66738b1'],
  ]],
  ['acceptance-runtime-20261015-r3/developer-engine3/2026-10-15T13-27-11-300Z-fac1a357',[
    ['calls/000066.request.json','fa4f538f7b411ec840d7cb20d52e3bdde6999b758a30812c2af2acdfd7adc2f3'],
    ['calls/000066.response.raw.json','9e315971ef1465e8712b9860d1a329e0b222415d617839c77b8fc6e2a3c0da7d'],
    ['calls/000067.response.raw.json','b40013f569272c6c808b0a8513b6efec9fb1b63d260e07ed193be65973391c8f'],
  ]],
  ['acceptance-runtime-20261015-r3/sparse-engine3/2026-10-15T13-22-22-029Z-f5f52fa6',[
    ['database-ValidationRun.json','f6fc4cc1b7b204a25b4a00bb2879388729d28c967542f07faf76cb347cdc3970'],
    ['database-ResearchPlan.json','66323a5ffdc2089905b3e5508f38f03dcff693017e60daa6ba72b2f1b631f670'],
    ['calls/000274.request.json','7a72c1d788cdb73503d36dc3efbaba51e2958a30d434f5cfdc4bd36facb1c421'],
    ['calls/000275.request.json','0f30a88fa9eb2176b2b1085a1edf5aa17f622340560a4b5671f2fd7088038208'],
    ['calls/000274.response.raw.json','7950e4d6390308f2ae70f6516f6cec49ef913615aabdaed8ba78a3f51a77b17c'],
    ['calls/000275.response.raw.json','9ea3244aa3f73efcd8faa216ae3065a710667b25660c5f3ec23a7532ef9a8a3f'],
  ]],
  ['same-material-bound-20261015-r2-sparse/executions/2026-10-15T12-49-28-942Z-bdcdce6d',[
    ['session.json','011f13e5521ebb53c89e6a695c4d5e719eb498797bba17a1bb7354dc5d8116d3'],
    ['checkpoint.json','0f8d33d045ab7ea22aa42e969c31bf83757bf1a57b5fc96c5bdc41bc79eeba90'],
    ['calls/000054.response.raw.json','b1dc2f66b6404bd1e51b6aa50c027546743790a5c0a2795fca3e5dd6552b5069'],
    ['steps/000068.finished.json','de3b44bfdf940f936d7cd53166d10e04001fc2ae4e8ce15e929514610dbdacf2'],
  ]],
  ['current-production-20261015-r14/specific-engine3/2026-10-15T10-36-14-001Z-be895679',[
    ['calls/000427.request.json','7ecd57a312206bc8e6f523ef7201ecdda1d58a216c06e676deb449ab74e7bd5e'],
    ['calls/000427.response.raw.json','12bf366e59ea16a8b6c2d40965fe0c6dae93f16ffd34db0603d3d63b5e4fd82e'],
    ['calls/000428.response.raw.json','0dbe0b7337c9f82dd1db8cb7784abfc6097f5686bd82c5cfcd794ad641f17ec3'],
  ]],
];
export const PUBLIC_JSON_FIXTURES=Object.freeze(groups.flatMap(([folder,files])=>files.map(([file,sha256])=>Object.freeze({path:base+folder+'/'+file,sha256,offlineOnly:true,uploadPermitted:false}))).sort((a,b)=>a.path.localeCompare(b.path)));
