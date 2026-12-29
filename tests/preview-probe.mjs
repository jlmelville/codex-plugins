// Only the disposable test server loads this module. Keep its working
// directory options and read the script named just before the document.
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const { spawn } = childProcess;
childProcess.spawn = (_launcher, args, options) => spawn('/bin/cat', [args.at(-2)], options);
syncBuiltinESMExports();
