// Optional local build diagnostics. Use as a preload, not a node -e entry:
// Next workers inherit execArgv and must never re-run the CLI in each worker.
// The caller supplies the existing credential-free verification environment.
if (process.env.N2C_ROOT_VERIFY_PHASE !== 'build') throw Error('BUILD_DIAGNOSTICS_VERIFICATION_ONLY');
process.on('uncaughtExceptionMonitor', error => {
  console.error('BUILD_DIAGNOSTIC_STACK', error && error.stack || String(error));
});
