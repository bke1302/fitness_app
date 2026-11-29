// One command for the whole safety net: node tests/run.mjs
//
// Data audits first, because they need no browser and catch the cheapest
// mistakes. Then the rendered checks, which start their own server so nothing
// outside this repo has to be running.
import { auditOrder } from './audit_order.mjs';
import { auditExercises } from './audit_exercises.mjs';
import { auditVolume, auditDuplicates, auditVariants, auditIntegrity, HE } from './audit_plans.mjs';
import { EX, PLANS } from './catalogue.mjs';
import { smoke } from './probe_smoke.mjs';
import { nutritionProbe } from './probe_nutrition.mjs';
import { progressionProbe } from './probe_progression.mjs';
import { gymProbe } from './probe_gym.mjs';
import { homeProbe } from './probe_home.mjs';

let failed = 0;
const pass = m => console.log('  PASS  ' + m);
const fail = (m, lines) => { failed++; console.log('  FAIL  ' + m); (lines || []).forEach(l => console.log('        ' + l)); };

console.log('\n── הקטלוג ──');
const days = Object.values(PLANS).reduce((n, p) => n + (p.days || []).length, 0);
const refs = Object.values(PLANS).reduce((n, p) =>
  n + (p.days || []).reduce((m, d) => m + (d.exercises || []).length, 0), 0);
console.log('  ' + Object.keys(EX).length + ' תרגילים · ' + Object.keys(PLANS).length +
            ' תוכניות · ' + days + ' ימי אימון · ' + refs + ' הפניות');

const integrity = auditIntegrity();
integrity.length ? fail('שלמות הקטלוג', integrity) : pass('שלמות הקטלוג — אין הפניה שבורה, אין שדה חסר');

console.log('\n── מרשם התרגילים ──');
const rx = auditExercises();
rx.length
  ? fail(rx.length + ' ממצאי מרשם', rx.map(f => '[' + f.key + '] ' + f.rule + ': ' + f.text))
  : pass('טווח חזרות, מנוחה ותיאור מתאימים לכל ' + Object.keys(EX).length + ' התרגילים');

console.log('\n── סדר התרגילים ──');
const order = auditOrder();
order.length
  ? fail(order.length + ' ממצאי סדר', order.map(f => '[' + f.plan + '/' + f.day + '] ' + f.rule + ': ' + f.text))
  : pass('כל ' + days + ' ימי האימון נקיים');

console.log('\n── תרגילים כפולים ──');
const dups = auditDuplicates();
dups.length ? fail(dups.length + ' כפילויות', dups) : pass('אין תרגיל שחוזר פעמיים באותו שבוע');

console.log('\n── ימי א׳ מול ב׳ ──');
const variants = auditVariants();
variants.length
  ? fail(variants.length + ' ימים שמתיימרים להיות שונים', variants)
  : pass('כל זוג וריאציות חולק פחות מחצי מהתרגילים');
(variants.known || []).forEach(k => console.log('        (פתוח ומתוכנן: ' + k + ')'));

console.log('\n── נפח שבועי ──');
const { rows, unmapped } = auditVolume();
if (unmapped.length) fail('קטגוריות שלא נספרות', unmapped);
const bad = rows.filter(r => !r.inherent && (r.under.length || r.over.length));
bad.length
  ? fail(bad.length + ' תוכניות מחוץ לטווח',
         bad.map(r => r.plan + ': ' + (r.under.length ? 'מתחת ל-MEV ' + r.under.join(', ') : '') +
                      (r.over.length ? '  מעל MRV ' + r.over.join(', ') : '')))
  : pass('כל תוכנית עם 3 ימים ומעלה בטווח לכל שריר');
rows.filter(r => r.inherent).forEach(r =>
  console.log('        (' + r.plan + (r.onramp ? ' — תוכנית לימוד של ארבעה שבועות, לא נמדדת בנפח גדילה)'
    : ' — ' + r.days + ' ימים בשבוע, מתחת ל-MEV מעצם התדירות)')));
rows.filter(r => (r.accepted || []).length).forEach(r =>
  console.log('        (' + r.plan + ' — מגבלת ציוד מוכרת: ' + r.accepted.join(', ') + ')'));

console.log('\n── שבועות העומס (2–3) ──');
const stretched = rows.filter(r => (r.overreach || []).length);
stretched.length
  ? fail(stretched.length + ' תוכניות בלי מרווח לעומס',
         stretched.map(r => r.plan + ' (' + r.days + ' ימים): ' + r.overreach.join(', ')))
  : pass('הסט הנוסף בשבועות 2–3 נכנס בכל תוכנית בלי לעבור 15% מעל MRV');

console.log('\n── רינדור ──');
const sm = await smoke();
if (sm.skipped)
  console.log('  דילוג  playwright לא מותקן — בדיקות הנתונים רצו, הרינדור לא נבדק');
else if (sm.problems.length || sm.errors.length)
  fail('בעיות רינדור', sm.problems.concat(sm.errors));
else
  pass(sm.configs + ' תצורות תוכנית · כל יום מרנדר · כל חלון תרגיל שלם');

console.log('\n── מסכי התזונה ──');
const nut = await nutritionProbe();
if (nut.skipped)
  console.log('  דילוג  playwright לא מותקן — חשבון התזונה נבדק, המסכים לא');
else if (nut.problems.length || nut.errors.length)
  fail('בעיות במסכי התזונה', nut.problems.concat(nut.errors));
else
  pass(nut.checks + ' בדיקות · קלוריות הארוחה תואמות למקרו שלה · היעד זהה בכל מסך');

console.log('\n── מנוע ההתקדמות ──');
const prog = await progressionProbe();
if (prog.skipped)
  console.log('  דילוג  playwright לא מותקן — ההתקדמות לא נבדקה');
else if (prog.problems.length || prog.errors.length)
  fail('מנוע ההתקדמות לא מקדם', prog.problems.concat(prog.errors));
else
  pass(prog.checks + ' תרגילים · המשקל עולה למי שמתחזק, יורד למי שנתקע, ושבוע הדילואד קל יותר');

console.log('\n── מצב אימון ──');
const gym = await gymProbe();
if (gym.skipped)
  console.log('  דילוג  playwright לא מותקן — מצב האימון לא נבדק');
else if (gym.problems.length || gym.errors.length)
  fail('תקלות במצב אימון', gym.problems.concat(gym.errors));
else
  pass(gym.checks + ' בדיקות בהקשות · סטים נשמרים, האימון נספר, ואפשר להתחיל אימון שני');

console.log('\n── אימוני בית ──');
const home = await homeProbe();
if (home.skipped)
  console.log('  דילוג  playwright לא מותקן — אימוני הבית לא נבדקו');
else if (home.problems.length || home.errors.length)
  fail('תקלות באימוני בית', home.problems.concat(home.errors));
else
  pass(home.checks + ' בדיקות · תדירות, מוט מתח, מעבר מתוכנית הלימוד, ניסוח המסך וההרשמה');

console.log('\n' + (failed ? '✗ ' + failed + ' קבוצות נכשלו' : '✓ הכל עבר') + '\n');
process.exit(failed ? 1 : 0);
