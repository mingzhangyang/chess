import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { agentGuideUrl, agentInviteMessage, agentServerUrl } from '../../src/components/AgentInvitePanel';
import { TRANSLATIONS, translate } from '../../src/i18n/translations';
import { formatAgentCode, parseAgentCode } from '../../shared/agentCode';

const SECRET = 'Ab3'.repeat(10) + 'xy';

test('the agent code round-trips and names the room', () => {
  const code = formatAgentCode('room123456', SECRET);
  assert.equal(code, `ROOM123456.${SECRET}`);
  assert.deepEqual(parseAgentCode(code), { roomId: 'ROOM123456', secret: SECRET });
  assert.equal(parseAgentCode(`ROOM123456.${SECRET}x`), null);
});

test('the message for the agent has the server address and code in every language', () => {
  for (const language of Object.keys(TRANSLATIONS) as (keyof typeof TRANSLATIONS)[]) {
    const t = (key: string, params?: Record<string, string | number>) => translate(language, key, params);
    const message = agentInviteMessage(t, 'https://chess.example', 'ROOM123456', { secret: SECRET, color: 'b' });
    assert.ok(message.includes(agentServerUrl('https://chess.example')), language);
    assert.ok(message.includes(`ROOM123456.${SECRET}`), language);
    assert.ok(message.includes('join_game') && message.includes('wait_for_turn'), language);
    assert.ok(message.includes(agentGuideUrl('https://chess.example')), language);
  }
});

test('every language has every agent text', () => {
  const keys = Object.keys((TRANSLATIONS.en as unknown as { agent: object }).agent).sort();
  for (const [language, tree] of Object.entries(TRANSLATIONS)) {
    assert.deepEqual(Object.keys((tree as unknown as { agent: object }).agent).sort(), keys, language);
  }
});

test('the guide for agents names the server, every tool and every room error', () => {
  const page = readFileSync(path.resolve('public/agents/index.html'), 'utf8');
  assert.match(page, /<link rel="canonical" href="https:\/\/chess\.orangely\.xyz\/agents\/" \/>/);
  assert.ok(page.includes('https://chess.orangely.xyz/mcp'));
  for (const name of ['join_game', 'get_state', 'wait_for_turn', 'make_move', 'resign']) {
    assert.ok(page.includes(`<code>${name}</code>`), name);
  }
  for (const code of ['invalid-code', 'not-joined', 'not-your-turn', 'illegal-move', 'game-over', 'rate-limited']) {
    assert.ok(page.includes(`<code>${code}</code>`), code);
  }
  assert.doesNotMatch(page, /<script/, 'the security policy blocks inline scripts');
  const sitemap = readFileSync(path.resolve('public/sitemap.xml'), 'utf8');
  assert.ok(sitemap.includes('<loc>https://chess.orangely.xyz/agents/</loc>'));
});
