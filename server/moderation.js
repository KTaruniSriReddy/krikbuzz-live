// Local, deterministic first line of defence for the fan chat.
// The LLM moderator (when configured) adds a second layer on top of this.

const LEET_MAP = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  '$': 's'
};

function normalize(text) {
  const base = String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '');

  const deLeeted = base.replace(/[013457@$]/g, (char) => LEET_MAP[char] || char);

  return `${base} ${deLeeted}`
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ABUSE_PATTERNS = [
  // Strong profanity and slurs, including stretched spellings.
  /\b(?:f+u+c+k+(?:e+r+|i+n+g+|e+d+)?|motherf+u+c+k+e+r+s?|sh+i+t+(?:ty|ting|e)?|b+i+t+c+h+(?:es|ing)?|bastard+s?|a+s+s+h+o+l+e+s?|a+r+s+e+h+o+l+e+s?|c+u+n+t+s?|d+i+c+k+h+e+a+d+s?|whore+s?|slut+s?|n+i+g+g+(?:er|a)s?|f+a+g+g+o+t+s?|retard(?:ed|s)?|rape[ds]?|rapist+s?)\b/i,
  /\b(?:chutiya|chutiy[ae]|gandu|gaandu|madarchod|bhosdi(?:ke|wale)?|behenchod|bhenchod|harami|kamina|kamine|kutta|kutte|suar)\b/i,
  // Threats and self-harm encouragement.
  /\b(?:kys|kill yourself|go die|hope you die|you should die|i(?:'ll| will) kill you|i(?:'ll| will) hurt you|you(?:'re| are) dead)\b/i,
  // Targeted insults.
  /\b(?:you|u|ur|youre|you're|you are|you're a|you are a|youre a)\s+(?:an?\s+)?(?:idiot|moron|stupid|dumb|loser|pathetic|worthless|trash|garbage|ugly|fat|clown|fool|imbecile|disgrace|joke)\b/i,
  /\b(?:shut up|stfu|gtfo)\b/i,
  /\b(?:idiot|moron|imbecile|clown)\b/i,
  /\b(?:no one|nobody)\s+(?:likes|cares about|wants)\s+you\b/i
];

export function localModeration(text) {
  const normalized = normalize(text);
  for (const pattern of ABUSE_PATTERNS) {
    if (pattern.test(normalized)) {
      return { blocked: true, reason: 'abusive language', source: 'local' };
    }
  }
  return { blocked: false, reason: null, source: 'local' };
}
