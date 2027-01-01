import { formatDateInTimeZone } from '../../../core/utils/date-input';
import type { BookingCriteria } from './mili-booking.component';

// Android's narrow, deterministic search shortcut. Never forward the entire transcript.
export function careRequest(text: string, previous?: BookingCriteria, now = Date.now()): BookingCriteria {
  const words = text.toLowerCase().trim();
  const tomorrow = /कल|\b(kal|tomorrow)\b/.test(words);
  const today = /आज|\b(aaj|today)\b/.test(words);
  const explicit = words.match(/\b(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\/(\d{1,2})\/(\d{4}))\b/);
  const date = explicit ? (explicit[1] ? explicit[0] :
    [explicit[6], explicit[5].padStart(2,'0'), explicit[4].padStart(2,'0')].join('-'))
    : tomorrow || today ? formatDateInTimeZone(new Date(now + (tomorrow ? 86400000 : 0))) : previous?.date ?? '';
  const period = /शाम|\b(shaam|sham|evening)\b/.test(words) ? 'evening'
    : /सुबह|\b(subah|morning)\b/.test(words) ? 'morning'
    : /दोपहर|\b(dopahar|afternoon)\b/.test(words) ? 'afternoon' : previous?.period ?? 'any';
  const treatment = words.match(/\b(root canal|cleaning|braces|implants?|extraction|filling|scaling)\b/)?.[0];
  const query = treatment ?? (/रूट कैनाल/.test(words) ? 'root canal' : previous?.query ?? '');
  const video = /वीडियो|\bvideo\b/.test(words) || (!/in[- ]clinic|in person/.test(words) && previous?.video === true);
  const named = words.match(/\bdr\.?\s+([a-z]+(?:\s+(?!in\b|at\b|on\b|for\b|tomorrow\b|today\b|near\b|with\b)[a-z]+)?)/);
  const dentist = named?.[1] ?? previous?.dentist;
  const clock = words.match(/\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\b|\b([01]\d|2[0-3]):([0-5]\d)\b/);
  const time = clock ? (clock[4] ?? String(Number(clock[1]) % 12 + (clock[3] === 'pm' ? 12 : 0)).padStart(2,'0')) +
    ':' + (clock[5] ?? clock[2] ?? '00') : previous?.time;
  const area = words.replace(explicit?.[0] ?? '', ' ').replace(named?.[0] ?? '', ' ').replace(clock?.[0] ?? '', ' ')
    .replace(/मुझे|वीडियो|अपॉइंटमेंट|अपॉइंटमेन्ट|बुक|करना|करनी|है|\b(i|want|need|would|like|to|book|appointment|appointments|an|for|with|schedule|at|on|available|slots?|video|consultation|in[- ]clinic|in person|dental|visit)\b/g,' ')
    .replace(/राठ/g,'Rath').replace(/नोएडा/g,'Noida')
    .replace(/आज|कल|शाम|सुबह|दोपहर|में|चाहिए|डेंटिस्ट|रूट कैनाल|\b(root canal|dentist|a|find|in|near|today|tomorrow|evening|morning|afternoon|aaj|kal|shaam|sham|subah|dopahar|mein|me|chahiye|please)\b/gi,' ')
    .replace(treatment ?? '', ' ').replace(/[.,!?।]/g,' ').replace(/\s+/g,' ').trim();
  const locality = /^[\p{L}\p{M}]+(?: [\p{L}\p{M}]+){0,2}$/u.test(area) ? area : previous?.locality ?? '';
  return { locality, query, period, date, video, dentist, time };
}
