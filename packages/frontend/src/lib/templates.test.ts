import { describe, expect, it } from 'vitest';
import { createProfile, profileServerFromInput } from './profile';
import { getTemplate, MCP_TEMPLATES } from './templates';

describe('MCP templates', () => {
  it('have unique ids that getTemplate resolves', () => {
    const ids = MCP_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const template of MCP_TEMPLATES) expect(getTemplate(template.id)).toBe(template);
    expect(getTemplate('missing')).toBeUndefined();
  });

  it.each(MCP_TEMPLATES)('$id is complete for its transport', ({ server }) => {
    expect(server.name).toMatch(/^[a-z0-9-]+$/);
    if (server.transport === 'stdio') expect(server.command).toBeTruthy();
    else expect(server.url).toMatch(/^https:/);
  });

  it('contain no literal secrets: redaction leaves them all unchanged', () => {
    const { redactedFields } = createProfile({
      name: 'templates',
      servers: MCP_TEMPLATES.map((t) =>
        profileServerFromInput({ ...t.server, name: t.server.name }),
      ),
    });
    expect(redactedFields).toEqual([]);
  });
});
