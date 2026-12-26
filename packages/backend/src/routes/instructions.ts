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

addTextFileRoutes(router, { resolve: resolveInstruction });

export default router;
