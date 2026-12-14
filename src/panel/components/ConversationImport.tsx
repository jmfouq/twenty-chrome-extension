import { useCallback, useEffect, useState } from 'react';
import { splitFullName } from '../../shared/emailDomains';
import {
  type ChatProvider,
  type ChatTarget,
  type ConnectorChat,
  type ConnectorState,
  findConnectorChat,
  getConnectorState,
  selectConnectorChat,
  sortChatsByLikeness,
} from '../api/connectorChats';
import { HostBlockedError, type TwentyClient } from '../api/TwentyClient';
import { createPerson, findPeopleByName } from '../api/twentyApi';
import { type Person } from '../api/types';
import { getPersonName, PersonRow } from './PersonRow';

type ConversationImportProps = {
  client: TwentyClient;
  provider: ChatProvider;
  conversationName: string;
  showPersonCard: boolean;
};

type ConnectorLoad =
  | { status: 'loading' }
  | { status: 'ready'; state: ConnectorState }
  | { status: 'blocked'; origin: string }
  | { status: 'error'; message: string };

const PROVIDER_LABELS: Record<ChatProvider, string> = { linkedin: 'LinkedIn', whatsapp: 'WhatsApp' };

const toErrorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

const toConnectorLoad = (error: unknown): ConnectorLoad =>
  error instanceof HostBlockedError
    ? { status: 'blocked', origin: error.origin }
    : { status: 'error', message: toErrorMessage(error) };

const getChatTarget = (conversationName: string, person: Person | null | undefined): ChatTarget => {
  const phone = person?.phones;
  const phoneNumber = phone?.primaryPhoneNumber?.replace(/^0+/, '');

  return {
    name: conversationName,
    phoneNumbers: phoneNumber ? [`${phone?.primaryPhoneCallingCode ?? ''}${phoneNumber}`] : [],
  };
};

const CHAT_DATE_FORMAT = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

const getChatLabel = (chat: ConnectorChat) =>
  [chat.name, chat.isGroup && 'groupe', chat.lastMessageAt && CHAT_DATE_FORMAT.format(new Date(chat.lastMessageAt))]
    .filter(Boolean)
    .join(' · ');

const withStep = <TResult,>(step: string, promise: Promise<TResult>) =>
  promise.catch((error: unknown) => {
    throw error instanceof HostBlockedError ? error : new Error(`${step} : ${toErrorMessage(error)}`);
  });

const describeThread = (state: ConnectorState, providerLabel: string) => {
  switch (state.kind) {
    case 'not-connected':
      return `Connecte ${providerLabel} dans Twenty (Réglages, Apps preferences) pour importer la conversation.`;
    case 'imports-all':
      return `Ton connecteur ${providerLabel} importe déjà toutes tes conversations. Pour les choisir une à une, règle l'import sur « Selected chats » dans Twenty.`;
    case 'imports-contacts':
      return `Ton connecteur ${providerLabel} importe les conversations des personnes présentes dans Twenty.`;
    case 'selected':
      return '✓ Conversation suivie dans Twenty.';
    case 'not-selected':
      return 'Conversation pas encore dans Twenty.';
  }
};

export const ConversationImport = ({ client, provider, conversationName, showPersonCard }: ConversationImportProps) => {
  const [person, setPerson] = useState<Person | null | undefined>(undefined);
  const [connector, setConnector] = useState<ConnectorLoad>({ status: 'loading' });
  const [chatChoices, setChatChoices] = useState<ConnectorChat[] | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const providerLabel = PROVIDER_LABELS[provider];

  const loadConnector = useCallback(
    async (target: ChatTarget) => {
      setConnector({ status: 'loading' });

      try {
        setConnector({ status: 'ready', state: await getConnectorState(client, provider, target) });
      } catch (loadError) {
        setConnector(toConnectorLoad(loadError));
      }
    },
    [client, provider],
  );

  useEffect(() => {
    let cancelled = false;

    // The person's phone is needed to recognize a chat the connector names after a number.
    findPeopleByName(client, splitFullName(conversationName, ''))
      .then((found) => found[0] ?? null)
      .catch(() => null)
      .then((found) => {
        if (!cancelled) {
          setPerson(found);
          void loadConnector(getChatTarget(conversationName, found));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [client, conversationName, loadConnector]);

  const connectorState = connector.status === 'ready' ? connector.state : null;
  const needsChat = connectorState?.kind === 'not-selected';
  const needsPerson = person === null;

  const selectChat = async (chat: ConnectorChat) => {
    if (connectorState?.kind !== 'not-selected') {
      return;
    }

    await withStep(`Suivi de la conversation`, selectConnectorChat(client, provider, connectorState, chat));
    setChatChoices(null);
    setConnector({ status: 'ready', state: { kind: 'selected', chat } });
  };

  const run = async (action: () => Promise<void>) => {
    setWorking(true);
    setError(null);

    try {
      await action();
    } catch (actionError) {
      if (actionError instanceof HostBlockedError) {
        setConnector(toConnectorLoad(actionError));
      } else {
        setError(toErrorMessage(actionError));
      }
    } finally {
      setWorking(false);
    }
  };

  const addToTwenty = () =>
    run(async () => {
      if (needsPerson) {
        setPerson(await createPerson(client, { ...splitFullName(conversationName, ''), companyId: null }));
      }

      if (connectorState?.kind === 'not-selected') {
        const { chat, chats } = await withStep(
          `Liste des conversations ${providerLabel}`,
          findConnectorChat(client, provider, connectorState.connectionId, getChatTarget(conversationName, person)),
        );

        if (chat) {
          await selectChat(chat);
        } else {
          setChatChoices(sortChatsByLikeness(chats, conversationName));
        }
      }
    });

  // The connector runs on its own domain, which Chrome only lets the extension reach once granted.
  const allowConnectorOrigin = async () => {
    if (
      connector.status === 'blocked' &&
      (await chrome.permissions.request({ origins: [`${connector.origin}/*`] }))
    ) {
      await loadConnector(getChatTarget(conversationName, person));
    }
  };

  const buttonLabel =
    needsPerson && needsChat
      ? 'Ajouter la personne et la conversation'
      : needsPerson
        ? 'Ajouter la personne'
        : 'Importer la conversation';

  const conversationSection = (
    <section className="section conversation-import">
      <h3>Conversation {providerLabel}</h3>
      <div className="conversation-card">
        <p className="conversation-name">{conversationName}</p>
        <p className="muted">
          {person === undefined && 'Recherche de la fiche…'}
          {person === null && 'Absente de Twenty.'}
          {person && (
            <a href={client.getRecordUrl('person', person.id)} target="_blank" rel="noreferrer">
              Fiche {getPersonName(person) || conversationName} ↗
            </a>
          )}
        </p>
        <p className="muted">
          {connector.status === 'loading' && `Vérification du connecteur ${providerLabel}…`}
          {connectorState && describeThread(connectorState, providerLabel)}
          {connector.status === 'error' && `Connecteur ${providerLabel} indisponible : ${connector.message}`}
          {connector.status === 'blocked' && `Chrome bloque l'accès au connecteur ${providerLabel}.`}
        </p>

        {chatChoices && (
          <label className="conversation-choice">
            <span className="muted">Conversation introuvable par son nom, choisis-la :</span>
            <select
              defaultValue=""
              disabled={working}
              onChange={(event) => {
                const chat = chatChoices.find(({ id }) => id === event.target.value);

                if (chat) {
                  void run(() => selectChat(chat));
                }
              }}
            >
              <option value="" disabled>
                Choisir une conversation
              </option>
              {chatChoices.map((chat) => (
                <option key={chat.id} value={chat.id}>
                  {getChatLabel(chat)}
                </option>
              ))}
            </select>
          </label>
        )}

        {error && <p className="error-text">{error}</p>}

        <div className="attachment-actions">
          {(needsPerson || needsChat) && !chatChoices && (
            <button
              type="button"
              className="button-primary"
              disabled={working || person === undefined || connector.status === 'loading'}
              onClick={() => void addToTwenty()}
            >
              {working ? 'Ajout en cours…' : buttonLabel}
            </button>
          )}
          {connector.status === 'blocked' && (
            <button type="button" className="button-secondary" onClick={() => void allowConnectorOrigin()}>
              Autoriser l'accès
            </button>
          )}
        </div>
      </div>
    </section>
  );

  return showPersonCard && person ? (
    <>
      {conversationSection}
      <section className="section">
        <h3>Personne</h3>
        <ul className="record-list">
          <PersonRow
            client={client}
            fallbackName={conversationName}
            fallbackSubtitle={person.company?.name ?? null}
            person={person}
            suggestedCompany={undefined}
            defaultExpanded
            subject={null}
            onAdd={async () => undefined}
            onPersonUpdated={setPerson}
          />
        </ul>
      </section>
    </>
  ) : (
    conversationSection
  );
};
