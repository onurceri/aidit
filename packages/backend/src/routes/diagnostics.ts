import { Router } from 'express';
import { checkServersReadiness, parseReadinessRequest } from '../diagnostics/mcpReadiness.js';

const router: ReturnType<typeof Router> = Router();

router.post('/readiness', (req, res) => {
  const parsed = parseReadinessRequest(req.body);
  if (!parsed.servers) {
    res.status(400).json({ error: 'invalid_body', message: parsed.error ?? 'Invalid body' });
    return;
  }

  res.status(200).json(checkServersReadiness(parsed.servers));
});

export default router;
