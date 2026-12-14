import { describe, expect, it } from 'vitest';
import { extractLinkedinConversation, extractWhatsappConversation } from './extractOpenConversation';

const buildDocument = (body: string) => new DOMParser().parseFromString(`<body>${body}</body>`, 'text/html');

describe('extractLinkedinConversation', () => {
  it('reads the thread open on the messaging page', () => {
    const document = buildDocument(`
      <div class="msg-title-bar"><a><h2 class="msg-entity-lockup__entity-title"> Antoine  GIRARD </h2></a></div>
    `);

    expect(extractLinkedinConversation(document)).toEqual({ name: 'Antoine GIRARD' });
  });

  it('reads an open chat bubble and skips minimized ones', () => {
    const document = buildDocument(`
      <div class="msg-overlay-conversation-bubble msg-overlay-conversation-bubble--is-minimized">
        <h2 class="msg-overlay-bubble-header__title">Armand Fonda</h2>
      </div>
      <div class="msg-overlay-conversation-bubble">
        <h2 class="msg-overlay-bubble-header__title">Antoine GIRARD</h2>
      </div>
    `);

    expect(extractLinkedinConversation(document)).toEqual({ name: 'Antoine GIRARD' });
  });

  it('reads a chat bubble rendered inside the LinkedIn shadow root', () => {
    const document = buildDocument('<div id="interop-outlet"></div>');
    const shadowRoot = document.querySelector('#interop-outlet')!.attachShadow({ mode: 'open' });

    shadowRoot.innerHTML = `
      <div class="msg-overlay-conversation-bubble msg-overlay-conversation-bubble--is-active">
        <h2 class="msg-overlay-bubble-header__title"> Antoine Etheimer </h2>
      </div>
    `;

    expect(extractLinkedinConversation(document)).toEqual({ name: 'Antoine Etheimer' });
  });

  it('returns nothing when no chat is open', () => {
    expect(extractLinkedinConversation(buildDocument('<main><h1>Feed</h1></main>'))).toBeNull();
  });
});

describe('extractWhatsappConversation', () => {
  it('reads the name of the open chat', () => {
    const document = buildDocument(`
      <div id="side"><header><span dir="auto">WhatsApp</span></header></div>
      <div id="main"><header><div><span dir="auto">Jonathan Yana</span></div></header></div>
    `);

    expect(extractWhatsappConversation(document)).toEqual({ name: 'Jonathan Yana' });
  });

  it('returns nothing when no chat is open', () => {
    expect(extractWhatsappConversation(buildDocument('<div id="side"></div>'))).toBeNull();
  });
});
