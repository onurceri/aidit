import { Router } from 'express';
import { undoCreation } from '../writer/undoCreate.js';
import { sendTextError } from './textFiles.js';

const router: ReturnType<typeof Router> = Router();

/** Deletes a file that aidit just created. The UI asks first. */
router.post('/', (req, res) => {
  const { undoId } = req.body as { undoId?: unknown };
  if (typeof undoId !== 'string') {
    res.status(400).json({ error: 'missing_param', message: '"undoId" is required' });
    return;
  }
  try {
    res.status(200).json({ deleted: undoCreation(undoId) });
  } catch (err) {
    sendTextError(res, err);
  }
});

export default router;
