export const DEFAULT_BOT_NAMES = ['Bluety'];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanName(name: string): string {
  return name.trim().replace(/^u\//i, '');
}

function triggerRegex(botNames: string[]): RegExp {
  const parts = ['!bluety\\b'];
  for (const raw of botNames) {
    const name = cleanName(raw);
    if (!name) continue;
    parts.push(`(?<![\\w/])u/${escapeRegex(name)}\\b`);
  }
  return new RegExp(`(${parts.join('|')})[,.:;?!-]*`, 'i');
}

/** True when the comment contains "!bluety" or mentions one of the bot accounts. */
export function hasTrigger(body: string, botNames: string[] = DEFAULT_BOT_NAMES): boolean {
  if (!body) return false;
  return triggerRegex(botNames).test(body);
}

/** Remove the first trigger (!bluety or u/Bluety) and return the remaining question. */
export function extractQuestion(body: string, botNames: string[] = DEFAULT_BOT_NAMES): string {
  if (!body) return '';
  const cleaned = body.replace(triggerRegex(botNames), ' ').replace(/\s+/g, ' ');
  return cleaned.trim();
}
