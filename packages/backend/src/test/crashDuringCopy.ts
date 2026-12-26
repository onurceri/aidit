/** Run as its own process: copies a skill and dies right after the nth file lands. */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const [sourcePath, destinationDir, name, crashAfter] = process.argv.slice(2);
const { createSkillAccess } = await import('../writer/skillAccess.js');
const { getEnabledPaths } = await import('../registry/pathRegistry.js');
const { executeFolderCopy, planFolderCopy } = await import('../writer/skillFolderCopy.js');

const destinationPath = `${destinationDir}/${name}/SKILL.md`;
const plan = planFolderCopy({
  sourcePath,
  destinationPath,
  content: fs.readFileSync(sourcePath, 'utf-8'),
  access: createSkillAccess(getEnabledPaths()),
  confirmGlobal: false,
});

const rename = fs.renameSync;
let renamed = 0;
fs.renameSync = (from, to) => {
  rename(from, to);
  if (++renamed === Number(crashAfter)) process.kill(process.pid, 'SIGKILL');
};
syncBuiltinESMExports();

executeFolderCopy(
  plan,
  {},
  {
    area: 'skill',
    action: 'copy',
    item: name,
    logicalId: `skill:${destinationPath}`,
    scope: 'project',
  },
);
