const PL_DIACRITICS = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;

const PL_WORDS = new Set([
  'jest', 'jak', 'czy', 'nie', 'co', 'że', 'się', 'dla', 'ale', 'gdzie',
  'kiedy', 'dlaczego', 'czemu', 'mam', 'mogę', 'można', 'proszę', 'dziękuję',
  'dzieki', 'dzięki', 'jaki', 'jaka', 'jakie', 'do', 'od', 'po', 'za',
  'przez', 'ten', 'ta', 'te', 'kto', 'lub', 'albo', 'bardzo', 'tylko',
  'jeszcze', 'już', 'błąd', 'blad', 'problem', 'działa', 'dziala', 'wersja',
  'pobrać', 'pobrac', 'zainstalować', 'zainstalowac', 'ustawić', 'ustawic',
  'muzyka', 'utwór', 'utwor', 'piosenka', 'pomoc', 'pomocy', 'hej', 'cześć',
  'czesc', 'witam', 'siema', 'może', 'mozna', 'trzeba', 'skąd', 'skad',
  'nowy', 'nowa', 'w', 'z', 'na', 'to', 'mi', 'ci', 'go', 'ich',
]);

const EN_WORDS = new Set([
  'the', 'is', 'are', 'how', 'does', 'do', 'can', 'could', 'i', 'my', 'you',
  'your', 'what', 'why', 'when', 'where', 'which', 'who', 'hello', 'hi',
  'hey', 'please', 'thanks', 'thank', 'help', 'with', 'for', 'and', 'but',
  'not', 'this', 'that', 'it', 'a', 'an', 'to', 'of', 'in', 'on', 'at',
  'work', 'works', 'working', 'install', 'installer', 'download', 'error',
  'bug', 'issue', 'fix', 'support', 'playlist', 'song', 'music', 'app',
  'need', 'want', 'anyone', 'someone', 'have', 'has', 'be', 'there',
]);

const WORD_RE = /[a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ]+/g;

export type Language = 'pl' | 'en';

/** Returns "pl" or "en". Falls back to "pl" when the text gives no signal. */
export function detectLanguage(text: string): Language {
  if (!text) {
    return 'pl';
  }
  if (PL_DIACRITICS.test(text)) {
    return 'pl';
  }
  const words = (text.match(WORD_RE) ?? []).map((word) => word.toLowerCase());
  let pl = 0;
  let en = 0;
  for (const word of words) {
    if (PL_WORDS.has(word)) pl += 1;
    if (EN_WORDS.has(word)) en += 1;
  }
  if (pl > en) return 'pl';
  if (en > pl) return 'en';
  if (en > 0) return 'en';
  return 'pl';
}
