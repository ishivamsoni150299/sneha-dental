import { formatDateInTimeZone } from '../../../core/utils/date-input';
import type { BookingCriteria } from './mili-booking.component';

// Android's narrow, deterministic search shortcut. Never forward the entire transcript.
export function careRequest(text: string, previous?: BookingCriteria, now = Date.now()): BookingCriteria {
  const words = text.toLowerCase().trim();
  const tomorrow = /कल|\b(kal|tomorrow)\b/.test(words);
  const today = /आज|\b(aaj|today)\b/.test(words);
  const date = tomorrow || today ? formatDateInTimeZone(new Date(now + (tomorrow ? 86400000 : 0))) : previous?.date ?? '';
  const period = /शाम|\b(shaam|sham|evening)\b/.test(words) ? 'evening'
    : /सुबह|\b(subah|morning)\b/.test(words) ? 'morning'
    : /दोपहर|\b(dopahar|afternoon)\b/.test(words) ? 'afternoon' : previous?.period ?? 'any';
  const treatment = words.match(/\b(root canal|cleaning|braces|implants?|extraction|filling|scaling)\b/)?.[0];
  const query = treatment ?? (/रूट कैनाल/.test(words) ? 'root canal' : previous?.query ?? '');
  const area = words.replace(/राठ/g,'Rath').replace(/नोएडा/g,'Noida')
    .replace(/आज|कल|शाम|सुबह|दोपहर|में|चाहिए|डेंटिस्ट|रूट कैनाल|\b(root canal|dentist|a|find|in|near|today|tomorrow|evening|morning|afternoon|aaj|kal|shaam|sham|subah|dopahar|mein|me|chahiye|please)\b/gi,' ')
    .replace(treatment ?? '', ' ').replace(/[.,!?।]/g,' ').replace(/\s+/g,' ').trim();
  const locality = /^[\p{L}\p{M}]+(?: [\p{L}\p{M}]+){0,2}$/u.test(area) ? area : previous?.locality ?? '';
  return { locality, query, period, date };
}
