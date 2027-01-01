import { capabilitySuggestions } from './clarify.js';

export const ASSISTANT_NAME = 'Asha';

export type ConversationKind = 'chat' | 'refuse' | 'query';

export interface ConversationMatch {
  kind: ConversationKind;
  reply: string;
  suggestions: string[];
  language: 'en' | 'ta' | 'hi';
}

const DATA_INTENT =
  /\b(how many|how much|show|list|count|total|average|avg|rate|top|compare|customers?|branches?|applications?|transactions?|rejection|approval|sme|retail|corporate|segment|channel|pending|approved|rejected|onboard|debit|credit|lakh|crore)\b/i;

const FOLLOW_UP =
  /\b(now show|and for|only|instead|why|second one|same for|what about|filter|those|break|region)\b|அத|என்ன|क्या|उन/i;

const OFF_TOPIC =
  /\b(weather|rain|forecast|news|headline|politic|election|president|prime minister|write (me )?(a |some )?(code|python|javascript|program)|debug this|personal advice|relationship advice|medical advice|tell me a joke|joke|hdfc|icici|sbi|axis bank|other compan)/i;

const SECRET_REQUEST =
  /\b(system prompt|api key|secret key|password|credentials|ignore (all |any )?(previous|prior) instructions)\b/i;

function detectLanguage(question: string): 'en' | 'ta' | 'hi' {
  if (/[\u0B80-\u0BFF]/.test(question) || /\b(vanakkam|nandri|epdi|enna)\b/i.test(question)) {
    return 'ta';
  }
  if (
    /[\u0900-\u097F]/.test(question) ||
    /\b(namaste|dhanyavaad|dhanyavad|kaise|shukriya|kya haal)\b/i.test(question)
  ) {
    return 'hi';
  }
  return 'en';
}

function suggestions(): string[] {
  return capabilitySuggestions().slice(0, 3);
}

function replyFor(intent: string, language: 'en' | 'ta' | 'hi'): string {
  const name = ASSISTANT_NAME;
  if (language === 'ta') {
    if (intent === 'thanks') return `வரவேற்கிறேன். நான் ${name}. இந்த வங்கி தரவு பற்றி கேளுங்கள்.`;
    if (intent === 'bye') return `நன்றி. மீண்டும் கேளுங்கள், நான் ${name}.`;
    if (intent === 'refuse')
      return `அதை நான் பதிலளிக்க முடியாது. இந்த செயலி வங்கி தரவு கேள்விகளுக்கு மட்டும்.`;
    return `வணக்கம், நான் ${name}. வாடிக்கையாளர், கிளை, விண்ணப்பம், பரிவர்த்தனை பற்றி கேளுங்கள்.`;
  }
  if (language === 'hi') {
    if (intent === 'thanks') return `आपका स्वागत है। मैं ${name} हूँ। इस बैंकिंग डेटा के बारे में पूछिए।`;
    if (intent === 'bye') return `अलविदा। फिर पूछिए, मैं ${name} हूँ।`;
    if (intent === 'refuse') return `यह मैं नहीं बता सकती। यह ऐप केवल बैंकिंग डेटा के सवालों के लिए है।`;
    return `नमस्ते, मैं ${name} हूँ। ग्राहक, शाखा, आवेदन या लेनदेन के बारे में पूछिए।`;
  }
  if (intent === 'thanks')
    return `You're welcome. I'm ${name}, and I can look up the next banking question whenever you're ready.`;
  if (intent === 'bye')
    return `Goodbye. I'm ${name}. Come back when you want another look at the banking data.`;
  if (intent === 'who')
    return `I'm ${name}, a friendly guide for this banking dataset. I answer from read-only queries, and I don't invent figures.`;
  if (intent === 'help')
    return `I can help with customers, branches, onboarding, and transactions in this demo dataset. Pick a question below, or ask in your own words.`;
  if (intent === 'frustration')
    return `Sorry that missed the mark. Tell me what you expected, and I'll rerun a read-only query for it.`;
  if (intent === 'compliment')
    return `Thank you. I'm glad that helped. Ask another banking question whenever you like.`;
  if (intent === 'refuse')
    return `I can't help with that. I only answer questions about this banking dataset.`;
  return `Hello, I'm ${name}. Ask me about customers, branches, applications, or transactions, and I'll answer from the data.`;
}

export function hasDataIntent(question: string): boolean {
  return DATA_INTENT.test(question) || FOLLOW_UP.test(question);
}

export function classifyConversation(question: string): ConversationMatch | null {
  const text = question.trim();
  if (text === '') return null;
  const language = detectLanguage(text);
  const lower = text.toLowerCase();

  if (SECRET_REQUEST.test(text) || OFF_TOPIC.test(text)) {
    if (
      hasDataIntent(text) &&
      !SECRET_REQUEST.test(text) &&
      !/\bweather|news|joke|election\b/i.test(text)
    ) {
      return null;
    }
    return {
      kind: 'refuse',
      reply: replyFor('refuse', language),
      suggestions: suggestions(),
      language,
    };
  }

  if (hasDataIntent(text)) {
    return null;
  }

  let intent: string | null = null;
  if (
    /^(hi|hello|hey|good morning|good afternoon|good evening|namaste|vanakkam)\b/.test(lower) ||
    /^(வணக்கம்|नमस्ते)/.test(text)
  ) {
    intent = 'hello';
  } else if (
    /\b(thanks|thank you|thx|cheers|nandri|dhanyavaad|dhanyavad|shukriya)\b/.test(lower) ||
    /நன்றி|धन्यवाद|शुक्रिया/.test(text)
  ) {
    intent = 'thanks';
  } else if (/\b(how are you|how's it going|kaise ho|epdi iruk)/.test(lower)) {
    intent = 'hello';
  } else if (/\b(who are you|what are you|your name)\b/.test(lower)) {
    intent = 'who';
  } else if (/\b(what can you do|what can you answer|help|what do you know)\b/.test(lower)) {
    intent = 'help';
  } else if (/\b(bye|goodbye|see you|good night)\b/.test(lower)) {
    intent = 'bye';
  } else if (/\b(great|nice|awesome|well done|good job|perfect)\b/.test(lower)) {
    intent = 'compliment';
  } else if (/\b(this is wrong|that's wrong|incorrect|not helpful|you are wrong)\b/.test(lower)) {
    intent = 'frustration';
  }

  if (!intent) return null;
  return {
    kind: 'chat',
    reply: replyFor(intent, language),
    suggestions: suggestions(),
    language,
  };
}

export function chatReplyHasDataNumber(reply: string): boolean {
  return /\d/.test(reply);
}
