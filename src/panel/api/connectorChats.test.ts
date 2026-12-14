import { describe, expect, it } from 'vitest';
import { findChat, findConnectorChat, selectConnectorChat, sortChatsByLikeness } from './connectorChats';
import { type TwentyClient } from './TwentyClient';

describe('findChat', () => {
  const chats = [
    { id: 'a', name: 'Antoine Etheimer' },
    { id: 'b', name: 'Antoine Girard' },
    { id: 'c', name: '+37258010106' },
  ];
  const byName = (name: string) => ({ name, phoneNumbers: [] });

  it('ignores case, accents and extra spaces', () => {
    expect(findChat(chats, byName(' antoine  GIRARD '))?.id).toBe('b');
    expect(findChat([{ id: 'd', name: 'Hélène Dupré' }], byName('Helene Dupre'))?.id).toBe('d');
  });

  it('returns null without an exact name', () => {
    expect(findChat(chats, byName('Antoine'))).toBeNull();
  });

  it('recognizes a chat named after the person phone number', () => {
    expect(findChat(chats, { name: 'Jevgeni Beloussov', phoneNumbers: ['+37258010106'] })?.id).toBe('c');
    expect(findChat(chats, { name: 'Jevgeni Beloussov', phoneNumbers: ['+33612345678'] })).toBeNull();
  });
});

describe('sortChatsByLikeness', () => {
  it('puts name matches first, then one-to-one chats, most recent first', () => {
    const chats = [
      { id: 'group', name: 'Bons plans', isGroup: true, lastMessageAt: '2026-12-09T15:50:00Z' },
      { id: 'old', name: 'Armand Fonda', lastMessageAt: '2026-12-01T10:00:00Z' },
      { id: 'recent', name: '+12 0 36', lastMessageAt: '2026-12-09T15:45:00Z' },
      { id: 'named', name: 'Jevgeni', lastMessageAt: '2026-11-01T10:00:00Z' },
    ];

    expect(sortChatsByLikeness(chats, 'Jevgeni Beloussov').map(({ id }) => id)).toEqual([
      'named',
      'recent',
      'old',
      'group',
    ]);
  });
});

describe('findConnectorChat', () => {
  const buildClient = (pages: Record<number, unknown>) => {
    const limits: number[] = [];
    const client = {
      callAppRoute: async (_path: string, body: { limit: number }) => {
        limits.push(body.limit);
        const page = pages[body.limit];

        if (page instanceof Error) {
          throw page;
        }

        return page;
      },
    } as unknown as TwentyClient;

    return { client, limits };
  };

  it('stops at the recent chats when the name is there', async () => {
    const { client, limits } = buildClient({ 50: { chats: [{ id: 'a', name: 'Denis Gabriel' }], hasMore: true } });

    expect((await findConnectorChat(client, 'linkedin', 'conn-1', { name: 'Denis Gabriel', phoneNumbers: [] })).chat?.id).toBe('a');
    expect(limits).toEqual([50]);
  });

  it('looks further back, and keeps the recent chats if that fails', async () => {
    const recent = { chats: [{ id: 'a', name: 'Armand Fonda' }], hasMore: true };
    const { client, limits } = buildClient({ 50: recent, 200: new Error('Twenty a répondu 500.') });

    expect(await findConnectorChat(client, 'linkedin', 'conn-1', { name: 'Denis Gabriel', phoneNumbers: [] })).toEqual({
      chat: null,
      chats: recent.chats,
    });
    expect(limits).toEqual([50, 200]);
  });
});

describe('selectConnectorChat', () => {
  it('selects every chat of a WhatsApp contact and keeps the existing selection', async () => {
    const bodies: unknown[] = [];
    const client = {
      callAppRoute: async (_path: string, body: unknown) => {
        bodies.push(body);
      },
    } as unknown as TwentyClient;

    await selectConnectorChat(
      client,
      'whatsapp',
      { kind: 'not-selected', connectionId: undefined, selectedChats: [{ id: 'x', name: 'Armand' }] },
      { id: 'a', name: 'Jonathan Yana', chatIds: ['a', 'b'] },
    );

    expect(bodies).toEqual([
      {
        connectedAccountId: undefined,
        selectedChats: [
          { id: 'x', name: 'Armand' },
          { id: 'a', name: 'Jonathan Yana' },
          { id: 'b', name: 'Jonathan Yana' },
        ],
      },
    ]);
  });
});
