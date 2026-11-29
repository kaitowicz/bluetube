const { spawnSync } = require('child_process');
const path = require('path');

delete process.env.ELECTRON_RUN_AS_NODE;

const electronPath = require('electron');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const result = spawnSync(electronPath, [process.cwd()], {
  stdio: 'inherit',
  env,
});

process.exit(result.status ?? 1);
