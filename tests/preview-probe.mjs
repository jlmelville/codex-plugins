// Only the disposable test server loads this module. Keep its working
// directory options and read the script named just before the document.
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const { execFile } = childProcess;
childProcess.execFile = (_launcher, args, options, done) => {
  const script = args.at(-2);
  // The server uses promisify(execFile), which expects a result with stdout.
  execFile('/bin/cat', [script], options, (error, stdout) => done(error, { stdout }));
};
syncBuiltinESMExports();
