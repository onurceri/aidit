/**
 * Bundle Monaco locally. By default @monaco-editor/react loads it from a CDN, which
 * would break offline use and aidit's "no outbound requests" promise.
 */
import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor/editor/editor.api.js';
// Editor features and their services must be registered before the first editor. Left out,
// Monaco pulls them in with the JSON mode, too late, and later editors throw UNKNOWN service.
import 'monaco-editor/features/register.all.js';
import 'monaco-editor/language/json/monaco.contribution.js';
import { jsonDefaults } from 'monaco-editor/languages/features/json/register.js';
import 'monaco-editor/languages/definitions/yaml/register.js';
import 'monaco-editor/languages/definitions/ini/register.js';
import 'monaco-editor/languages/definitions/markdown/register.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker.js?worker';

self.MonacoEnvironment = {
  getWorker(_workerId: string, label: string) {
    return label === 'json' ? new JsonWorker() : new EditorWorker();
  },
};

// JSONC files allow comments and trailing commas, as the backend does. Editors mark such a
// model with a `.jsonc` path; every other JSON model stays strict.
jsonDefaults.setDiagnosticsOptions({
  validate: true,
  schemas: [
    {
      uri: 'aidit://schemas/jsonc',
      fileMatch: ['*.jsonc'],
      schema: { allowComments: true, allowTrailingCommas: true },
    },
  ],
});

loader.config({ monaco });
