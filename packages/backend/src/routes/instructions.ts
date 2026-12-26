import { Router } from 'express';
import { listInstructions, resolveInstruction } from '../instructions/discover.js';
import { watchLinkTargets } from '../watcher/textWatcher.js';
import { addTextFileRoutes } from './textFiles.js';

const router: ReturnType<typeof Router> = Router();

router.get('/', (_req, res) => {
  const result = listInstructions();
  watchLinkTargets(
    result.files
      .filter((file) => file.realPath && file.locations.some((location) => location.isLink))
      .map((file) => file.realPath as string),
  );
  res.status(200).json(result);
});

/** AGENTS.md is read by many tools, so it belongs to none of them. */
function instructionAgent(id: string): string | null {
  if (/claude/i.test(id)) return 'claude-code';
  return /codex|AGENTS\.override\.md$/.test(id) ? 'codex' : null;
}

addTextFileRoutes(router, {
  resolve: resolveInstruction,
  owner: (id) => ({ area: 'instruction', agent: instructionAgent(id) }),
});

export default router;
