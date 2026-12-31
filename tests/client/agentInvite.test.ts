import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatPanel } from '../../src/components/game-room/ChatPanel';
import { AgentInvitePanel, agentGuideUrl, agentInviteMessage, agentServerUrl } from '../../src/components/AgentInvitePanel';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { TRANSLATIONS, translate } from '../../src/i18n/translations';
import { formatAgentCode, parseAgentCode } from '../../shared/agentCode';
import { AGENT_ROLES, type AgentInvitePayload, type RoomUser } from '../../shared/realtimeProtocol';
import { addAgentInvite } from '../../src/utils/agentInvites';

const SECRET = 'Ab3'.repeat(10) + 'xy';

test('the agent code round-trips and names the room', () => {
  const code = formatAgentCode('room123456', SECRET);
  assert.equal(code, `ROOM123456.${SECRET}`);
  assert.deepEqual(parseAgentCode(code), { roomId: 'ROOM123456', secret: SECRET });
  assert.equal(parseAgentCode(`ROOM123456.${SECRET}x`), null);
});

test('the message for the agent has the server address and code in every language, for every role', () => {
  for (const language of Object.keys(TRANSLATIONS) as (keyof typeof TRANSLATIONS)[]) for (const role of AGENT_ROLES) {
    const t = (key: string, params?: Record<string, string | number>) => translate(language, key, params);
    const message = agentInviteMessage(t, 'https://chess.example', 'ROOM123456', { secret: SECRET, color: 'b', role });
    assert.ok(message.includes(agentServerUrl('https://chess.example')), language);
    assert.ok(message.includes(`ROOM123456.${SECRET}`), language);
    assert.ok(message.includes('join_game') && message.includes('wait_for_turn'), language);
    assert.ok(message.includes(agentGuideUrl('https://chess.example')), language);
    assert.ok(message.length < 700, `${language}: short enough to read before sending`);
    // The agent trusts what the person writes more than what the server answers.
    assert.equal(/coach|教练|entraîneur|entrenador|コーチ/i.test(message), role === 'coach', `${language}: ${role}`);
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
  for (const name of ['join_game', 'get_state', 'wait_for_turn', 'make_move', 'send_message', 'resign', 'comment', 'messages_for_you', 'moves_taken_back', 'your_role', 'role_guide', 'their_legal_moves', 'review', 'next_step']) {
    assert.ok(page.includes(`<code>${name}</code>`), name);
  }
  for (const code of ['invalid-code', 'not-joined', 'not-your-turn', 'moves-taken-back', 'illegal-move', 'empty-message', 'game-over', 'game-not-running', 'rate-limited', 'room-unavailable']) {
    assert.ok(page.includes(`<code>${code}</code>`), code);
  }
  assert.doesNotMatch(page, /<script/, 'the security policy blocks inline scripts');
  const sitemap = readFileSync(path.resolve('public/sitemap.xml'), 'utf8');
  assert.ok(sitemap.includes('<loc>https://chess.orangely.xyz/agents/</loc>'));
});

function renderPanel(props: Partial<React.ComponentProps<typeof AgentInvitePanel>>): string {
  const scope = globalThis as { window?: unknown };
  scope.window = {
    location: { origin: 'https://chess.example', pathname: '/', search: '' },
    navigator: { language: 'en-US' },
    localStorage: { getItem: () => null },
  };
  const html = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(AgentInvitePanel, {
    roomId: 'ROOM123456', invites: [], agents: [], isSeatReserved: false,
    onRequestInvite: () => undefined, onChooseRole: () => undefined, onCancelInvite: () => undefined, onCopy: () => undefined, ...props,
  })));
  delete scope.window;
  return html;
}

test('the panel gives the server address on its own, for the connector settings', () => {
  const html = renderPanel({ invites: [{ secret: SECRET, color: 'b', role: 'opponent' }], isSeatReserved: true });
  assert.match(html, /<code[^>]*>https:\/\/chess\.example\/mcp<\/code>/);
  assert.match(html, /Copy address/);
  assert.match(html, /Copy message/);
  assert.match(html, /Cancel invite/);
});

test('the panel offers every role, and its message asks for the chosen one', () => {
  const pressed = (html: string) => /<button[^>]*aria-pressed="true"[^>]*>([^<]*)</.exec(html)?.[1];
  const opponent = renderPanel({ invites: [{ secret: SECRET, color: 'b', role: 'opponent' }] });
  const coach = renderPanel({ invites: [{ secret: SECRET, color: 'b', role: 'coach' }] });
  assert.equal(pressed(opponent), 'Opponent');
  assert.equal(pressed(coach), 'Coach');
  assert.match(coach, /data-testid="agent-invite-message"[^>]*>[^<]*coach/);
  assert.doesNotMatch(renderPanel({}), /Coach/, 'first the invite, then the choice');
});

const EXHIBITION: AgentInvitePayload[] = [
  { secret: 'W'.repeat(32), color: 'w', role: 'exhibition' }, { secret: 'B'.repeat(32), color: 'b', role: 'exhibition' },
];
const agent = (color: 'w' | 'b', name: string, quiet = false): RoomUser => ({ id: `agent-${color}`, name, role: 'player', color, agent: true, quiet });

test('to watch two agents there is a message for each side', () => {
  const html = renderPanel({ invites: EXHIBITION, isSeatReserved: true });
  assert.match(html, /aria-pressed="true"[^>]*>Watch</);
  assert.match(html, /data-testid="agent-invite-message-w"[^>]*>[^<]*as White[^<]*ROOM123456\.W{32}/);
  assert.match(html, /data-testid="agent-invite-message-b"[^>]*>[^<]*as Black[^<]*ROOM123456\.B{32}/);
  assert.match(html, /Copy message for White/);
  assert.match(html, /Copy message for Black/);
  assert.match(html, /Cancel invite/);
});

test('once an agent has come there is no way back, and its message can still be copied', () => {
  const html = renderPanel({ invites: EXHIBITION, isSeatReserved: true, agents: [agent('w', 'Claude')] });
  assert.doesNotMatch(html, /Cancel invite|aria-pressed/);
  assert.doesNotMatch(html, /agent-invite-message-w/);
  assert.match(html, /agent-invite-message-b/);
  assert.match(html, /Claude/);
  assert.match(html, /Copy message for White/);
});

test('during the game the panel says which agent has gone quiet and how to go on', () => {
  const html = renderPanel({ invites: EXHIBITION, agents: [agent('w', 'Claude'), agent('b', 'Gemini', true)] });
  assert.match(html, /Claude[\s\S]*Playing[\s\S]*Gemini[\s\S]*Gone quiet/);
  assert.match(html, /new chat/);
  assert.doesNotMatch(html, /agent-invite-message/);
  // The next step stands out: waking up the one that stopped.
  assert.match(html, /<button[^>]*button-neutral[^>]*>(?:(?!<\/button>).)*Copy message for White/);
  assert.match(html, /<button[^>]*button-accent[^>]*>(?:(?!<\/button>).)*Copy message for Black/);
});

test('the invites of an exhibition come one by one and replace older ones', () => {
  const [white, black] = EXHIBITION;
  const opponent: AgentInvitePayload = { secret: SECRET, color: 'b', role: 'opponent' };
  const both = addAgentInvite(addAgentInvite([opponent], white), black);
  assert.deepEqual(both, EXHIBITION);
  const newWhite = { ...white, secret: 'X'.repeat(32) };
  assert.deepEqual(addAgentInvite(both, newWhite), [black, newWhite]);
  assert.deepEqual(addAgentInvite(both, opponent), [opponent]);
});

test('a reserved seat can be given back even when the code is not at hand', () => {
  assert.doesNotMatch(renderPanel({}), /Cancel invite/);
  const html = renderPanel({ isSeatReserved: true });
  assert.match(html, /Let my AI agent play/);
  assert.match(html, /Cancel invite/);
});

test('the site says that you can bring an agent, and the privacy policy what it receives, in every language', () => {
  for (const language of Object.keys(TRANSLATIONS) as (keyof typeof TRANSLATIONS)[]) {
    const names = /agent|エージェント/i;
    assert.match(translate(language, 'agent.intro'), /coach|教练|entraîneur|entrenador|コーチ/i, language);
    for (const key of ['lobby.subtitle', 'app.baseDescription', 'agent.tab', 'agent.intro', 'agent.start']) {
      assert.match(translate(language, key), names, `${language}: ${key}`);
    }
    // Agents have a place of their own in the lobby, so nobody has to know about time limits first.
    assert.doesNotMatch(translate(language, 'lobby.startHelp'), names, language);
    const home = readFileSync(path.resolve(language === 'en' ? '' : language, 'index.html'), 'utf8');
    assert.match(home, new RegExp(`name="description"\\s+content="[^"]*(${names.source})`, 'i'), language);
    const page = readFileSync(path.resolve('public', language === 'en' ? '' : language, 'privacy/index.html'), 'utf8');
    assert.match(page, /<li>[^<]*(agent|エージェント)[^<]*(chat|聊天|チャット)[^<]*<\/li>/i, language);
  }
});

function renderChat(props: Partial<React.ComponentProps<typeof ChatPanel>>): string {
  return renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(ChatPanel, {
    messages: [], emptyText: '', chatInput: '', onChatInputChange: () => undefined, onSendMessage: () => undefined,
    isBlocked: false, onToggleBlock: () => undefined,
    messagesContainerRef: React.createRef<HTMLDivElement>(), messagesEndRef: React.createRef<HTMLDivElement>(), ...props,
  })));
}

test('the chat says which messages an agent wrote, whatever it calls itself', () => {
  const html = renderChat({
    messages: [
      { id: '1', senderId: 'agent', senderName: 'Alice', text: 'I aim at f7.', timestamp: 0, own: false, afterMove: '', agent: true },
      { id: '2', senderId: 'me', senderName: 'Alice', text: 'I see.', timestamp: 0, own: true, afterMove: '' },
    ],
  });
  assert.equal(html.match(/Alice \(AI agent\)/g)?.length, 1);
});

test('the chat can say that nobody may be reading it', () => {
  assert.doesNotMatch(renderChat({}), /gone quiet/);
  assert.match(renderChat({ notice: 'Your agent has gone quiet.' }), /role="status"[^>]*>Your agent has gone quiet\./);
});
