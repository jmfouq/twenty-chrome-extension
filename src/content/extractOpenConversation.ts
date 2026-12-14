import { type OpenConversation } from '../shared/types';

// The messaging page shows one thread; elsewhere chats open as bubbles at the bottom of the page.
const LINKEDIN_CONVERSATION_TITLE_SELECTORS = [
  '.msg-title-bar .msg-entity-lockup__entity-title',
  '.msg-overlay-conversation-bubble:not(.msg-overlay-conversation-bubble--is-minimized) .msg-overlay-bubble-header__title',
];
// LinkedIn renders its chat bubbles inside this element's shadow root.
export const LINKEDIN_SHADOW_HOST_SELECTOR = '#interop-outlet';
const WHATSAPP_CONVERSATION_TITLE_SELECTOR = '#main header span[dir="auto"]';

const cleanText = (value: string | null | undefined) => value?.replace(/\s+/g, ' ').trim() || null;

const findFirstText = (roots: ParentNode[], selectors: string[]) => {
  for (const selector of selectors) {
    for (const element of roots.flatMap((root) => [...root.querySelectorAll(selector)])) {
      const text = cleanText(element.getAttribute('title') ?? element.textContent);

      if (text) {
        return text;
      }
    }
  }

  return null;
};

export const extractLinkedinConversation = (document: Document): OpenConversation | null => {
  const shadowRoot = document.querySelector(LINKEDIN_SHADOW_HOST_SELECTOR)?.shadowRoot;
  const name = findFirstText(shadowRoot ? [document, shadowRoot] : [document], LINKEDIN_CONVERSATION_TITLE_SELECTORS);

  return name ? { name } : null;
};

export const extractWhatsappConversation = (document: Document): OpenConversation | null => {
  const name = findFirstText([document], [WHATSAPP_CONVERSATION_TITLE_SELECTOR]);

  return name ? { name } : null;
};
