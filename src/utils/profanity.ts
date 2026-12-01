const BLOCKED_WORDS = [
  "fuck",
  "shit",
  "bitch",
  "asshole",
  "bastard",
  "dick",
  "pussy",
  "cunt",
  "nigger",
  "faggot",
  "slut",
  "whore",
  "retard",
  "rape",
  "nazi",
];

const PATTERN = new RegExp(`\\b(${BLOCKED_WORDS.join("|")})\\b`, "gi");

export function containsProfanity(text: string): boolean {
  if (!text) return false;
  PATTERN.lastIndex = 0;
  return PATTERN.test(text);
}

export function sanitizeText(text: string, maxLen = 40): string {
  if (!text) return "";
  PATTERN.lastIndex = 0;
  const cleaned = text.replace(PATTERN, (m) => "*".repeat(m.length));
  return cleaned.replace(/[<>]/g, "").trim().slice(0, maxLen);
}
