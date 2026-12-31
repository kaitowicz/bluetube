import { detectLanguage } from './language.ts';
import type { Language } from './language.ts';
import { isKarmaAllowed, karmaMissing } from './karma.ts';
import type { KarmaStatus } from './karma.ts';
import { answerMessages, formatReply, karmaGateMessage } from './prompt.ts';
import type { ChatMessage } from './prompt.ts';
import { extractQuestion, hasTrigger } from './trigger.ts';

export type CommentInput = {
  commentId: string;
  body: string;
  authorName: string | null;
  postTitle?: string;
  subredditName: string;
};

export type ProcessDeps = {
  botNames: string[];
  gate: { check(username: string): Promise<KarmaStatus> };
  chat: (
    messages: ChatMessage[],
    options: { maxTokens: number; temperature: number },
  ) => Promise<string>;
  reply: (commentId: string, text: string) => Promise<void>;
  claim: (commentId: string) => Promise<boolean>;
  log?: (message: string) => void;
};

export type ProcessResult =
  | { status: 'skipped'; reason: string }
  | { status: 'duplicate'; commentId: string }
  | { status: 'gated'; commentId: string; author: string; lang: Language; karma: number; missing: number }
  | { status: 'replied'; commentId: string; author: string; lang: Language };

function isBotAuthor(author: string, botNames: string[]): boolean {
  const lower = author.toLowerCase();
  return botNames.some((name) => name.replace(/^u\//i, '').toLowerCase() === lower);
}

/**
 * Handle one new comment: trigger check, dedupe, karma gate, model call, reply.
 * Below the karma threshold the bot replies with a friendly message and never calls the model.
 */
export async function processComment(
  input: CommentInput,
  deps: ProcessDeps,
): Promise<ProcessResult> {
  const log = deps.log ?? ((message: string) => console.log(message));
  const { commentId, body, authorName } = input;

  if (!commentId || !authorName) {
    return { status: 'skipped', reason: 'brak id lub autora' };
  }
  if (isBotAuthor(authorName, deps.botNames)) {
    return { status: 'skipped', reason: 'komentarz bota' };
  }
  if (!hasTrigger(body, deps.botNames)) {
    return { status: 'skipped', reason: 'brak wywołania' };
  }
  const question = extractQuestion(body, deps.botNames);
  if (!question) {
    return { status: 'skipped', reason: 'puste pytanie' };
  }

  const claimed = await deps.claim(commentId);
  if (!claimed) {
    return { status: 'duplicate', commentId };
  }

  const lang = detectLanguage(question);
  let karmaStatus: KarmaStatus;
  try {
    karmaStatus = await deps.gate.check(authorName);
  } catch (error) {
    log(`Błąd pobierania karmy dla u/${authorName}: ${String(error)}`);
    throw error;
  }

  if (!isKarmaAllowed(karmaStatus)) {
    const missing = karmaMissing(karmaStatus);
    const message = formatReply(
      karmaGateMessage({ threshold: karmaStatus.threshold, karma: karmaStatus.karma, missing }, lang),
      lang,
    );
    await deps.reply(commentId, message);
    return {
      status: 'gated',
      commentId,
      author: authorName,
      lang,
      karma: karmaStatus.karma,
      missing,
    };
  }

  const subreddit = input.subredditName || 'bluetube';
  const context = input.postTitle
    ? `Komentarz pod postem na r/${subreddit}: ${input.postTitle}`
    : undefined;
  const answer = await deps.chat(answerMessages(question, lang, context), {
    maxTokens: 600,
    temperature: 0.2,
  });
  const trimmed = (answer ?? '').trim();
  if (!trimmed) {
    throw new Error('Model zwrócił pustą odpowiedź');
  }
  await deps.reply(commentId, formatReply(trimmed, lang));
  return { status: 'replied', commentId, author: authorName, lang };
}
