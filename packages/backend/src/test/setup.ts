import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Keep tests away from the real ~/.config/aidit. Must run before any module
// that reads these at import time (src/dataDir.ts, src/db/db.ts).
const home = mkdtempSync(join(tmpdir(), 'aidit-test-'));
process.env.HOME = home;
process.env.XDG_CONFIG_HOME = join(home, '.config');
process.env.AIDIT_DATA_DIR = join(home, '.config', 'aidit');
process.env.AIDIT_DB_PATH = ':memory:';
