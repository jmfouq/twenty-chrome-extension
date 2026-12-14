import { extractWhatsappConversation } from './extractOpenConversation';
import { publishSnapshot } from './publishSnapshot';

publishSnapshot(() => ({ source: 'whatsapp', conversation: extractWhatsappConversation(document) }));
