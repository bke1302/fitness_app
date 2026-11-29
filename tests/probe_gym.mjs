// Gym mode, driven by taps and typing the way a lifter drives it.
//
// Every other probe calls functions. That is why four defects sat here
// unseen: nothing ever pressed "התחל אימון" twice, went back a screen, or
// finished a session and looked at the week counter. A tester who did found,
// in one afternoon:
//
//   - after one finished workout the next/prev buttons stayed hidden, so the
//     second workout of a visit could not get past its first exercise;
//   - a set already ticked came back blank on returning to its screen, and
//     the next save wrote the session without it — the heavy first set that
//     earns the next kettlebell was the one most often lost;
//   - bodyweight lifts (push-ups, chin-ups) were never recorded at all,
//     because a set needed kg > 0 to be saved;
//   - a session done entirely in here never marked the day complete;
//   - the rest timer after an unpaired lift restarted whatever ran last,
//     so a get-up written with 75 s rested 90 one day and 45 the next.
import { launch, available } from './pw.mjs';
import { serve } from './serve.mjs';

export async function gymProbe() {
  if (!await available()) return { skipped: true, checks: 0, problems: [], errors: [] };
  const server = await serve();
  const port = server.address().port;
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [], problems = [];
  page.on('pageerror', e => errors.push('PAGE: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });
  page.on('dialog', d => d.accept());
  const want = (cond, text) => { if (!cond) problems.push(text); };

  try {
    await page.goto('http://localhost:' + port + '/index.html', { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('pf_users', JSON.stringify([{
        id: 'u1', name: 'בדיקה', weight: 78, height: 178, age: 31, goal: 'lean_bulk', activity: 1.55,
        gender: 'm', meal_count: 5, workout_freq: 3, workout_location: 'home', home_equipment: 'kb',
        kb_weights: [16, 20],
      }]));
      localStorage.setItem('pf_active_user_id', 'u1');
      localStorage.setItem('pf_onboarded', '1');
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(600);

    const start = async pid => {
      await page.evaluate(p => window.showPanel(p, null), pid);
      await page.waitForTimeout(300);
      await page.locator('#panel-' + pid + ' >> text=התחל אימון').first().click();
      await page.waitForTimeout(400);
    };
    const title = () => page.evaluate(() =>
      document.querySelector('#gym-body .gym-name')?.innerText || document.querySelector('.gym-done-title')?.innerText || '');
    const timer = () => page.evaluate(() => document.getElementById('gym-ring-text')?.textContent || '');
    const nextShown = () => page.evaluate(() => {
      const n = document.getElementById('gym-next');
      return !!n && getComputedStyle(n).display !== 'none';
    });
    const val = id => page.evaluate(i => document.getElementById(i)?.value, id);
    const plan = await page.evaluate(() => {
      const d = window.WORKOUT_PLANS.home_kb3.days;
      return { a0: window.EX[d[0].exercises[0]].name, b0: window.EX[d[1].exercises[0]].name };
    });

    // ── day A: an unpaired lift, then a pair ───────────────────────────────
    await start('push');
    want(await title() === plan.a0, 'האימון לא נפתח בתרגיל הראשון של התוכנית: ' + await title());
    await page.fill('#gym-sr-kg-0', '16'); await page.fill('#gym-sr-reps-0', '1');
    await page.click('#gym-chk-0'); await page.waitForTimeout(300);
    want(await timer() === '1:15', 'טיימר המנוחה אחרי קימה טורקית אמור להיות 1:15 לפי התוכנית, מוצג ' + await timer());

    await page.click('#gym-next'); await page.waitForTimeout(300);
    // chin-up by reps alone, press with the bell
    await page.fill('#gym-p-reps-0-a', '6'); await page.click('#gym-p-chk-0-a'); await page.waitForTimeout(200);
    await page.fill('#gym-p-kg-0-b', '16'); await page.fill('#gym-p-reps-0-b', '13');
    await page.click('#gym-p-chk-0-b'); await page.waitForTimeout(200);

    // back and forward: what was typed must still be there
    await page.click('#gym-prev'); await page.waitForTimeout(250);
    want(await val('gym-sr-kg-0') === '16' && await val('gym-sr-reps-0') === '1',
      'סט שסומן חוזר ריק אחרי "הקודם"');
    await page.click('#gym-next'); await page.waitForTimeout(250);
    want(await val('gym-p-reps-0-a') === '6' && await val('gym-p-kg-0-b') === '16' && await val('gym-p-reps-0-b') === '13',
      'סבב שסומן בזוג חוזר ריק אחרי "הקודם" ו"הבא"');

    // nothing on this screen may sit outside the viewport
    const outside = await page.evaluate(() => [...document.querySelectorAll('#gym-body *')].filter(e => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && (r.left < -1 || r.right > innerWidth + 1);
    }).length);
    want(outside === 0, outside + ' אלמנטים במסך הזוג חורגים מרוחב המסך');

    // a reload mid-session keeps the sets, including the bodyweight one
    await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(500);
    const saved = await page.evaluate(() => {
      const l = JSON.parse(localStorage.getItem('pf_setlog2') || '{}');
      return { press: (l.kbPress || [])[0]?.sets || [], chin: (l.chinupHome || [])[0]?.sets || [] };
    });
    want(saved.press.some(s => s.kg === 16 && s.reps === 13), 'הסט של הלחיצה (16×13) אבד ברענון');
    want(saved.chin.some(s => s.reps === 6), 'מתח שנרשם בחזרות בלבד לא נשמר — תרגילי משקל גוף לא מתועדים');

    // ── finish, and the day counts ────────────────────────────────────────
    await start('push');
    for (let i = 0; i < 12 && await nextShown(); i++) { await page.click('#gym-next'); await page.waitForTimeout(200); }
    want(await title() === 'סיימת', 'לא הגענו למסך הסיום: ' + await title());
    const complete = await page.evaluate(() =>
      Object.values(JSON.parse(localStorage.getItem('proFit_log') || '{}')).some(d => d && d.__complete));
    want(complete, 'אימון שהושלם במצב אימון לא סומן כיום שבוצע');

    // ── a second workout in the same visit ────────────────────────────────
    await page.locator('.gym-done-screen >> text=סגור').click(); await page.waitForTimeout(300);
    await start('pull');
    want(await nextShown(), 'באימון השני באותו ביקור כפתור "הבא" נעלם — אי אפשר להתקדם');
    want(await title() === plan.b0, 'האימון השני לא נפתח בתרגיל הראשון שלו: ' + await title());
    await page.click('#gym-chk-0'); await page.waitForTimeout(250);
    want(await timer() === '1:00', 'טיימר המנוחה אחרי סווינג אמור להיות 1:00 לפי התוכנית, מוצג ' + await timer());

    return { skipped: false, checks: 12, problems, errors };
  } finally {
    await browser.close();
    server.close();
  }
}
