import { type TwentyClient } from './TwentyClient';

export type ChatProvider = 'linkedin' | 'whatsapp';

// A WhatsApp contact can span several chats, all listed in chatIds.
export type ConnectorChat = {
  id: string;
  name: string;
  chatIds?: string[];
  isGroup?: boolean;
  lastMessageAt?: string | null;
};

type ImportPolicy = 'ALL' | 'CONTACTS_ONLY' | 'SELECTED';

type ConnectorSettingsView =
  | { isConnected: false }
  | {
      isConnected: true;
      connection: { id?: string; name: string };
      settings: { importPolicy: ImportPolicy; selectedChats: ConnectorChat[] };
    };

export type ConnectorState =
  | { kind: 'not-connected' }
  | { kind: 'imports-all' }
  | { kind: 'imports-contacts' }
  | { kind: 'selected'; chat: ConnectorChat }
  | { kind: 'not-selected'; connectionId: string | undefined; selectedChats: ConnectorChat[] };

// The connector's own picker loads 50 chats; asking for 200 at once can outlast its 30s route timeout.
const CHAT_PAGE_SIZE = 50;
const CHAT_LIST_MAX_COUNT = 200;

const normalizeName = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

// The connector names a chat after the counterpart's WhatsApp profile, or their number when they have none.
export type ChatTarget = { name: string; phoneNumbers: string[] };

const toDigits = (value: string) => value.replace(/\D/g, '');

const isPhoneOf = (chatName: string, phoneNumbers: string[]) =>
  /^[\d\s().+-]+$/.test(chatName) &&
  phoneNumbers.some((phoneNumber) => toDigits(phoneNumber) === toDigits(chatName));

export const findChat = (chats: ConnectorChat[], target: ChatTarget) =>
  chats.find((chat) => normalizeName(chat.name) === normalizeName(target.name)) ??
  chats.find((chat) => isPhoneOf(chat.name, target.phoneNumbers)) ??
  null;

const nameTokens = (name: string) => new Set(normalizeName(name).split(' ').filter((token) => token.length > 1));

const byRecency = (left: ConnectorChat, right: ConnectorChat) =>
  (right.lastMessageAt ?? '').localeCompare(left.lastMessageAt ?? '');

// The open chat is most likely a one-to-one chat with a recent message, or one whose name shares a word.
export const sortChatsByLikeness = (chats: ConnectorChat[], name: string) => {
  const tokens = nameTokens(name);
  const rank = (chat: ConnectorChat) =>
    ([...nameTokens(chat.name)].some((token) => tokens.has(token)) ? 0 : 2) + (chat.isGroup ? 1 : 0);

  return [...chats].sort((left, right) => rank(left) - rank(right) || byRecency(left, right));
};

export const getConnectorState = async (
  client: TwentyClient,
  provider: ChatProvider,
  target: ChatTarget,
): Promise<ConnectorState> => {
  const view = await client.callAppRoute<ConnectorSettingsView>(`/${provider}/settings`);

  if (!view.isConnected) {
    return { kind: 'not-connected' };
  }

  const { importPolicy, selectedChats } = view.settings;

  if (importPolicy === 'ALL') {
    return { kind: 'imports-all' };
  }

  if (importPolicy === 'CONTACTS_ONLY') {
    return { kind: 'imports-contacts' };
  }

  const chat = findChat(selectedChats, target);

  return chat
    ? { kind: 'selected', chat }
    : { kind: 'not-selected', connectionId: view.connection.id, selectedChats };
};

const listConnectorChats = async (
  client: TwentyClient,
  provider: ChatProvider,
  connectionId: string | undefined,
  limit: number,
) =>
  client.callAppRoute<{ chats: ConnectorChat[]; hasMore?: boolean }>(`/${provider}/chats`, {
    connectedAccountId: connectionId,
    limit,
  });

export const findConnectorChat = async (
  client: TwentyClient,
  provider: ChatProvider,
  connectionId: string | undefined,
  target: ChatTarget,
) => {
  const recent = await listConnectorChats(client, provider, connectionId, CHAT_PAGE_SIZE);
  const recentMatch = findChat(recent.chats, target);

  if (recentMatch || !recent.hasMore) {
    return { chat: recentMatch, chats: recent.chats };
  }

  try {
    const all = await listConnectorChats(client, provider, connectionId, CHAT_LIST_MAX_COUNT);

    return { chat: findChat(all.chats, target), chats: all.chats };
  } catch {
    return { chat: null, chats: recent.chats };
  }
};

// The connector imports the history and new messages of every selected chat.
export const selectConnectorChat = async (
  client: TwentyClient,
  provider: ChatProvider,
  state: Extract<ConnectorState, { kind: 'not-selected' }>,
  chat: ConnectorChat,
) => {
  await client.callAppRoute(`/${provider}/settings/update`, {
    connectedAccountId: state.connectionId,
    selectedChats: [...state.selectedChats, ...(chat.chatIds ?? [chat.id]).map((id) => ({ id, name: chat.name }))],
  });
};
