// Training at home: the things a plan promises on its settings screen and
// then has to keep on the days themselves.
//
// Each check here stands for something a tester or a reviewer found by using
// the app rather than by reading it:
//
//   - a whole-body plan chosen with "4 a week" was scheduled on consecutive
//     days, every muscle trained again twenty-four hours later;
//   - the plan put chin-ups in twice a week and never asked about a bar;
//   - the four-week learning plan had no way out but a sentence telling the
//     lifter to go and find a setting;
//   - 105 seconds was printed as "1.8 דק׳", and "4×5–8" as "8–5×4";
//   - a pair was labelled with three different set counts;
//   - a forty-second carry was stored as forty reps and became a strength record;
//   - sign-up never asked where the lifter trains.
import { launch, available } from './pw.mjs';
import { serve } from './serve.mjs';

export async function homeProbe() {
  if (!await available()) return { skipped: true, checks: 0, problems: [], errors: [] };
  const server = await serve();
  const port = server.address().port;
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [], problems = [];
  let checks = 0;
  page.on('pageerror', e => errors.push('PAGE: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });
  page.on('dialog', d => d.accept());
  const want = (cond, text) => { checks++; if (!cond) problems.push(text); };

  const profile = async (extra, more) => {
    await page.evaluate(([x, m]) => {
      localStorage.clear();
      localStorage.setItem('pf_users', JSON.stringify([Object.assign({
        id: 'u1', name: 'בדיקה', weight: 78, height: 178, age: 31, goal: 'lean_bulk', activity: 1.55,
        gender: 'm', meal_count: 5, workout_freq: 3, workout_location: 'home', home_equipment: 'kb',
        kb_weights: [16, 20],
      }, x)]));
      localStorage.setItem('pf_active_user_id', 'u1');
      localStorage.setItem('pf_onboarded', '1');
      Object.entries(m || {}).forEach(([k, v]) => localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)));
    }, [extra || {}, more || {}]);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
  };
  const startGym = async pid => {
    await page.evaluate(p => window.showPanel(p, null), pid);
    await page.waitForTimeout(250);
    await page.locator('#panel-' + pid + ' >> text=התחל אימון').first().click();
    await page.waitForTimeout(350);
  };
  const closeGym = async () => { await page.evaluate(() => window.closeGymMode && window.closeGymMode()); await page.waitForTimeout(200); };
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };

  try {
    await page.goto('http://localhost:' + port + '/index.html', { waitUntil: 'networkidle' });

    // ── frequency: whole-body home plans stop at three, never back to back ──
    for (const eq of ['none', 'band', 'kb_start']) {
      for (const freq of [4, 5, 6]) {
        await profile({ home_equipment: eq, workout_freq: freq });
        const dows = await page.evaluate(() => window._resolvePlan(window.getActiveUser()).dows);
        const adjacent = dows.some((d, i) => i && d - dows[i - 1] === 1);
        want(dows.length === 3 && !adjacent,
          'ציוד ' + eq + ' עם ' + freq + ' אימונים בשבוע: נקבעו ימים ' + dows.join(',') + ' — תוכנית לכל הגוף בימים רצופים');
      }
    }
    // kettlebell at four or more: the upper/lower plan, four days, and the
    // physiotherapist's limits hold on every pair of back-to-back days
    for (const freq of [3, 4, 5, 6]) {
      await profile({ home_equipment: 'kb', workout_freq: freq });
      const k = await page.evaluate(() => {
        const u = window.getActiveUser(), p = window._resolvePlan(u);
        return { key: window._getPlanKey(u), dows: p.dows, days: p.days.map(d => d.exercises) };
      });
      want(k.key === (freq >= 4 ? 'home_kb4' : 'home_kb3') && k.dows.length === (freq >= 4 ? 4 : 3),
        'קטלבל עם ' + freq + ' אימונים בשבוע קיבל ' + k.key + ' עם ' + k.dows.length + ' ימים');
      const over = ['kbPress', 'kbHalfKneelPress', 'kbPushPress', 'kbGetUp'];
      const clash = [];
      k.dows.forEach((d, i) => {
        const j = (i + 1) % k.dows.length, gap = (k.dows[j] - d + 7) % 7;
        if (gap !== 1) return;
        const a = k.days[i % k.days.length], b = k.days[j % k.days.length];
        if (a.includes('kbSwing') && b.includes('kbSwing')) clash.push('סווינג');
        if (a.some(x => over.includes(x)) && b.some(x => over.includes(x))) clash.push('מעל הראש');
        if (a.includes('chinupHome') && b.includes('chinupHome')) clash.push('מתח');
      });
      want(!clash.length, 'קטלבל ' + freq + ' בשבוע: בימים רצופים — ' + clash.join(', '));
    }
    // dumbbells are an upper/lower split and keep their four days
    await profile({ home_equipment: 'db', workout_freq: 4 });
    want((await page.evaluate(() => window._resolvePlan(window.getActiveUser()).dows)).length === 4,
      'תוכנית המשקולות (עליון/תחתון) איבדה את ארבעת הימים שלה');

    // ── fewer sessions than days: every day comes round ──
    for (const freq of [1, 2]) {
      await profile({ home_equipment: 'kb', workout_freq: freq });
      const seen = await page.evaluate(f => {
        const p = window._resolvePlan(window.getActiveUser()); const out = new Set();
        for (let wk = 0; wk < 6; wk++) { const o = window._rotOffset(p, f, wk); for (let i = 0; i < f; i++) out.add(p.days[(i + o) % p.days.length].id); }
        return [...out];
      }, freq);
      want(seen.length === 3, freq + ' אימונים בשבוע בתוכנית של שלושה ימים: לא כל הימים מגיעים — ' + seen.join(','));
      const live = await page.evaluate(() => {
        const u = window.getActiveUser(), p = window._resolvePlan(u), o = window._rotOffset(p, p.dows.length);
        const cfg = window._buildDayCfg(u);
        return p.dows.every((d, i) => cfg[d].panel === p.days[(i + o) % p.days.length].id);
      });
      want(live, 'לוח השבוע לא משתמש בסבב הימים');
    }
    // settings: home frequencies do not name gym splits
    await profile({ home_equipment: 'kb', workout_freq: 5 });
    await page.evaluate(() => { window.showPanel('settings', null); window._syncHomeEq(); });
    const opts = await page.evaluate(() => [...document.getElementById('sf-workout-freq').options].map(o => o.textContent).join('|'));
    want(!/דחיפה|משיכה|סגנון/.test(opts), 'בהגדרות של מתאמן בית אפשרויות התדירות מתארות פיצולי מכון: ' + opts);
    await page.evaluate(() => { document.getElementById('sf-workout-location').value = 'gym'; window._syncHomeEq(); });
    want(/סגנון/.test(await page.evaluate(() => [...document.getElementById('sf-workout-freq').options].map(o => o.textContent).join('|'))),
      'במכון אפשרויות התדירות איבדו את הניסוח שלהן');

    await profile({ pullup_bar: 'no' });
    const nb = await page.evaluate(() => {
      const p = window._resolvePlan(window.getActiveUser());
      return p.days.map(d => ({ ex: d.exercises, pairs: (d.supersets || []).map(s => s.pair) }));
    });
    want(!nb.some(d => d.ex.includes('chinupHome') || d.pairs.some(p => p.includes('chinupHome'))),
      'בלי מוט מתח, התוכנית עדיין כוללת מתח');
    want(nb[0].ex[1] === 'doorRow' && nb[0].pairs[0][0] === 'doorRow' && nb[1].ex[0] === 'doorRow' && nb[1].pairs[0][0] === 'doorRow',
      'בלי מוט מתח, המשיכה לא הוחלפה בחתירה באותו מקום ובאותו זוג: ' + JSON.stringify(nb.slice(0, 2)));
    want(nb.every(d => new Set(d.ex).size === d.ex.length), 'ההחלפה למי שאין לו מוט יצרה תרגיל כפול באותו יום');
    const rowsA = await page.evaluate(() => { window.showPanel('push', null);
      return [...document.querySelectorAll('#panel-push .ex-table tbody tr[onclick] .ex-name-main')].map(e => e.textContent.trim()); });
    want(!rowsA.some(n => n.includes('מתח')) && rowsA.some(n => n.includes('חתירה אופקית')),
      'בלי מוט מתח, טבלת היום עדיין מציגה מתח: ' + rowsA.join(' | '));
    // the stand-in can itself be swapped, and the choice sticks
    await page.evaluate(() => window.applySwap('doorRow', 'kbRow', 0)); await page.waitForTimeout(300);
    const swapped = await page.evaluate(() => { const d = window._resolvePlan(window.getActiveUser()).days[0]; return [d.exercises[1], d.supersets[0].pair[0]]; });
    want(swapped[0] === 'kbRow' && swapped[1] === 'kbRow', 'מי שאין לו מוט החליף את החתירה, וקיבל הודעת הצלחה בלי שהיום השתנה: ' + swapped.join(','));
    // with a bar nothing moves
    await profile({ pullup_bar: 'yes' });
    want(await page.evaluate(() => window._resolvePlan(window.getActiveUser()).days[0].exercises[1]) === 'chinupHome',
      'למי שיש מוט, המתח נעלם מהתוכנית');
    // dumbbells and bodyweight get a stand-in too
    for (const eq of ['none', 'db', 'kb_start']) {
      await profile({ home_equipment: eq, pullup_bar: 'no', workout_freq: eq === 'db' ? 4 : 3 });
      const left = await page.evaluate(() => window._resolvePlan(window.getActiveUser()).days
        .some(d => d.exercises.includes('chinupHome') || new Set(d.exercises).size !== d.exercises.length));
      want(!left, 'ציוד ' + eq + ' בלי מוט: נשאר מתח או נוצר תרגיל כפול');
    }

    // ── the words on the screen ──
    await profile({});
    await startGym('push');
    want((await page.evaluate(() => document.querySelector('.gym-counter').textContent)).startsWith('שלב 1 מתוך 4'),
      'המונה במצב אימון לא סופר שלבים: ' + await page.evaluate(() => document.querySelector('.gym-counter').textContent));
    await page.click('#gym-next'); await page.waitForTimeout(250);
    const pairHead = await page.evaluate(() => ({
      ss: document.querySelector('.gym-ss').textContent,
      label: document.querySelector('.gym-sets-label').innerHTML,
      labelText: document.querySelector('.gym-sets-label').textContent,
    }));
    want(/1:45 דק׳/.test(pairHead.ss) && !/1\.8/.test(pairHead.ss), 'מנוחה של 105 שניות לא מוצגת כ-1:45: ' + pairHead.ss);
    want((pairHead.label.match(/<bdi dir="ltr">/g) || []).length === 2,
      'מרשם הסטים בזוג לא עטוף בכיוון קבוע, והמספרים יתהפכו: ' + pairHead.label);
    want(/^4×3–10\s*\/\s*4×5–8 לצד$/.test(pairHead.labelText.trim()), 'מרשם הזוג שגוי: ' + pairHead.labelText);
    await closeGym();
    const tableRest = await page.evaluate(() => document.querySelector('#panel-push .ss-meta').textContent);
    want(/1:45 דק׳/.test(tableRest), 'כותרת הזוג בטבלה לא מציגה 1:45: ' + tableRest);
    await page.evaluate(() => window.openModal('kbPress')); await page.waitForTimeout(250);
    const pill = await page.evaluate(() => document.querySelector('#m-info .info-pill strong').innerHTML);
    want(pill.startsWith('<bdi dir="ltr">4×5–8</bdi>'), 'בחלון התרגיל המרשם לא עטוף בכיוון קבוע: ' + pill);
    await page.evaluate(() => window.closeModal()); await page.waitForTimeout(150);
    want(await page.evaluate(() => [window._fmtSec(45), window._fmtSec(90), window._fmtSec(105), window._fmtSec(120), window._fmtSec(150)].join('|'))
      === '45 שנ׳|90 שנ׳|1:45 דק׳|2 דק׳|2:30 דק׳', 'ניסוח זמני המנוחה השתנה');

    // ── one set count per pair, in a plan whose rounds and sets differ ──
    const monday = (() => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7); return iso(d); })();
    await profile({ workout_location: 'gym', workout_freq: 3, workout_split: '3ss' }, { pf_meso_start: monday });
    const ss = await page.evaluate(() => {
      const p = window._resolvePlan(window.getActiveUser());
      const out = [];
      p.days.forEach(d => (d.supersets || []).forEach(s => s.pair.forEach(k =>
        out.push({ k, want: window.roundsToday(s), got: parseInt(window.setsLabelFor(k)), week: window.currentWave(p).week }))));
      return out;
    });
    want(ss.length > 0 && ss[0].week === 2, 'הבדיקה לא הגיעה לשבוע 2 של תוכנית הסופרסטים');
    const off = ss.filter(x => x.want !== x.got);
    want(!off.length, 'בתוכנית הסופרסטים חלון התרגיל מציג מספר סטים אחר ממספר הסבבים: ' +
      off.slice(0, 3).map(x => x.k + ' ' + x.got + '≠' + x.want).join(', '));

    // ── a carry is seconds ──
    await profile({ home_equipment: 'kb_start' });
    await startGym('push');
    for (let i = 0; i < 5; i++) { await page.click('#gym-next'); await page.waitForTimeout(150); }
    want(await page.evaluate(() => document.getElementById('gym-sr-reps-0').placeholder) === 'שנ׳',
      'הליכת מזוודה מבקשת חזרות במקום שניות');
    want(/30–45\s*שנ׳/.test(await page.evaluate(() => document.querySelector('.gym-target-val').textContent)),
      'היעד של תרגיל זמן לא אומר כמה שניות');
    // The faint tick on an empty set button was written through a shell that
    // ate a backslash, and shipped as the two characters "¹3".
    want(await page.evaluate(() => getComputedStyle(document.getElementById('gym-chk-1'), '::after').content) === '"✓"',
      'כפתור הסט הריק לא מציג וי: ' + await page.evaluate(() => getComputedStyle(document.getElementById('gym-chk-1'), '::after').content));
    await page.fill('#gym-sr-kg-0', '16'); await page.fill('#gym-sr-reps-0', '40');
    await page.click('#gym-chk-0'); await page.waitForTimeout(250);
    const carry = await page.evaluate(() => ({
      pr: window.getPRs().kbSuitcaseCarry || null,
      elog: (window.getElog() || {}).kbSuitcaseCarry || null,
      log: (JSON.parse(localStorage.getItem('pf_setlog2') || '{}').kbSuitcaseCarry || [])[0]?.sets || [],
    }));
    want(!carry.pr && !carry.elog, 'ארבעים שניות של הליכה נרשמו כשיא כוח של ארבעים חזרות');
    want(carry.log.some(s => s.kg === 16 && s.reps === 40), 'הליכת המזוודה לא נשמרה ביומן הסטים');
    await closeGym();

    // ── out of the learning plan ──
    await profile({ home_equipment: 'kb_start' });
    const waves = await page.evaluate(() => { const p = window._resolvePlan(window.getActiveUser()); return window.currentWave(p).of; });
    want(waves === 4, 'תוכנית הלימוד לא סופרת ארבעה שבועות: ' + waves);
    want(await page.evaluate(() => !document.querySelector('.dw-grad-ready') && !!document.querySelector('.dw-grad-skip')),
      'בלי נתוני דדליפט, ההצעה לעבור לתוכנית המלאה כבר מודגשת או שאין דרך לדלג');
    const dl = n => ({ date: daysAgo(n), sets: [{ kg: 16, reps: 12 }, { kg: 16, reps: 12 }, { kg: 16, reps: 12 }] });
    const short = n => ({ date: daysAgo(n), sets: [{ kg: 16, reps: 12 }, { kg: 16, reps: 12 }, { kg: 16, reps: 10 }] });
    await profile({ home_equipment: 'kb_start' },
      { pf_setlog2: { kbDeadlift: [dl(2), short(5), dl(7), dl(9), dl(12), dl(14)] } });
    want(await page.evaluate(() => !document.querySelector('.dw-grad-ready')),
      'ההצעה לעבור הופיעה אחרי אימון אחד בלבד של שלושה סטים מלאים');
    await profile({ home_equipment: 'kb_start' }, { pf_setlog2: { kbDeadlift: [dl(2), dl(5)] } });
    want(await page.evaluate(() => !document.querySelector('.dw-grad-ready')),
      'ההצעה לעבור הופיעה אחרי שני אימוני דדליפט בלבד, בסוף השבוע הראשון');
    // earned inside the session: the offer has to appear without a reload
    await profile({ home_equipment: 'kb_start' }, { pf_setlog2: { kbDeadlift: [dl(2), dl(5), dl(7), dl(9), dl(12)] } });
    await startGym('push');
    for (let i = 0; i < 3; i++) { await page.fill('#gym-sr-kg-' + i, '16'); await page.fill('#gym-sr-reps-' + i, '12'); await page.click('#gym-chk-' + i); await page.waitForTimeout(120); }
    await closeGym();
    want(await page.evaluate(() => !!document.querySelector('#panel-push .dw-grad-ready')),
      'המבחן עבר בתוך האימון, וההצעה לעבור מופיעה רק אחרי רענון');
    await profile({ home_equipment: 'kb_start' }, { pf_setlog2: { kbDeadlift: [dl(2), dl(5), dl(7), dl(9), dl(12), dl(14)] }, pf_meso_start: daysAgo(40) });
    await page.evaluate(() => window.showPanel('push', null)); await page.waitForTimeout(200);
    want(await page.evaluate(() => !!document.querySelector('#panel-push .dw-grad-ready')),
      'שני אימונים של 3×12 בדדליפט, ואין הצעה לעבור לתוכנית המלאה');
    await page.locator('#panel-push .dw-grad-btn').click(); await page.waitForTimeout(400);
    const after = await page.evaluate(() => {
      const u = JSON.parse(localStorage.getItem('pf_users'))[0];
      const p = window._resolvePlan(window.getActiveUser());
      return { eq: u.home_equipment, key: window._getPlanKey(window.getActiveUser()), week: window.currentWave(p).week,
               first: document.querySelector('#panel-push .ex-table tbody tr[onclick] .ex-name-main')?.textContent.trim() };
    });
    want(after.eq === 'kb' && after.key === 'home_kb3', 'הכפתור לא העביר לתוכנית המלאה: ' + JSON.stringify(after));
    want(after.week === 1, 'התוכנית המלאה לא נפתחה בשבוע 1 אלא בשבוע ' + after.week);
    want(after.first === await page.evaluate(() => window.EX.kbGetUp.name), 'המסך לא התעדכן לתוכנית המלאה: ' + after.first);

    // ── a new plan starts at its first week ──
    await profile({ workout_location: 'gym', workout_freq: 4 }, { pf_meso_start: daysAgo(24) });
    await page.evaluate(() => {
      window.showPanel('settings', null);
      document.getElementById('sf-workout-location').value = 'home';
      document.getElementById('sf-home-equipment').value = 'none';
      window._syncHomeEq();
      window.saveSettingsForm();
    });
    await page.waitForTimeout(400);
    want(await page.evaluate(() => window.currentWave(window._resolvePlan(window.getActiveUser())).week) === 1,
      'מעבר לתוכנית חדשה באמצע מחזור לא התחיל אותה משבוע 1');
    want(await page.evaluate(() => !document.getElementById('sf-freq-hint').hidden),
      'נבחרו 4 אימונים לתוכנית של 3, ואין הסבר על המסך');

    // ── bodyweight lifts from the exercise window ──
    await profile({});
    await page.evaluate(() => window.openModal('pushup')); await page.waitForTimeout(250);
    await page.fill('#msl-pushup-reps-1', '14'); await page.fill('#msl-pushup-reps-2', '12');
    await page.evaluate(() => document.querySelector('.msl-save-btn').click()); await page.waitForTimeout(250);
    const pu = await page.evaluate(() => (JSON.parse(localStorage.getItem('pf_setlog2') || '{}').pushup || [])[0]?.sets || []);
    want(pu.some(s => s.reps === 14), 'שכיבות סמיכה שנרשמו מחלון התרגיל בלי משקל לא נשמרו');
    await page.evaluate(() => window.closeModal()); await page.waitForTimeout(150);

    // ── how far to the next bell ──
    await profile({}, { pf_setlog2: { kbPress: [{ date: daysAgo(2), sets: [{ kg: 16, reps: 10 }, { kg: 16, reps: 8 }, { kg: 16, reps: 8 }, { kg: 16, reps: 8 }] }] } });
    const goal = await page.evaluate(() => window.prescribe('kbPress').goal);
    want(goal && goal.next === 20 && goal.bar === 13 && goal.have === 10, 'ההתקדמות לקטלבל הבא לא מחושבת: ' + JSON.stringify(goal));
    await startGym('push');
    await page.click('#gym-next'); await page.waitForTimeout(250);
    want(/10\s*מתוך\s*13/.test(await page.evaluate(() => document.querySelector('.kb-goal-txt')?.textContent || '')),
      'פס ההתקדמות לקטלבל הבא לא מוצג במצב אימון');
    await closeGym();
    await profile({ kb_weights: [16] }, { pf_setlog2: { kbPress: [{ date: daysAgo(2), sets: [{ kg: 16, reps: 6 }] }] } });
    want(!(await page.evaluate(() => window.prescribe('kbPress').goal)), 'מוצג יעד לקטלבל הבא למי שיש לו קטלבל אחד');

    // ── sign-up asks where you train ──
    await page.evaluate(() => { localStorage.clear(); });
    await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(500);
    await page.fill('#ob-name', 'נועה'); await page.fill('#ob-age', '29');
    await page.fill('#ob-weight', '62'); await page.fill('#ob-height', '166');
    await page.click('#ob-next'); await page.waitForTimeout(150);
    await page.locator('#ob-step-2 .goal-btn').first().click(); await page.click('#ob-next'); await page.waitForTimeout(150);
    await page.locator('#ob-step-3 .act-btn').first().click(); await page.click('#ob-next'); await page.waitForTimeout(150);
    await page.locator('.ob-loc-btn[data-loc="home"]').click();
    await page.selectOption('#ob-home-equipment', 'kb');
    await page.click('#ob-next'); await page.waitForTimeout(300);
    want(await page.evaluate(() => document.getElementById('onboard-overlay').style.display !== 'none' && !localStorage.getItem('pf_users')),
      'ההרשמה עם קטלבל נגמרה בלי שסומן אף קטלבל');
    await page.locator('#ob-kb-weights .kbw-chip[data-kg="12"]').click();
    await page.selectOption('#ob-pullup-bar', 'no');
    want(await page.evaluate(() => document.getElementById('ob-split-wrap').style.display === 'none'),
      'בהרשמה לאימוני בית עדיין מוצגת בחירת סגנון של מכון');
    want(await page.evaluate(() => document.getElementById('ob-freq-hint').hidden),
      'בהרשמה: 4 אימונים בקטלבל מקבלים הסבר שהתוכנית עד 3, אף שיש תוכנית של 4');
    await page.locator('.ob-freq-btn[data-freq="5"]').click(); await page.waitForTimeout(150);
    want(await page.evaluate(() => !document.getElementById('ob-freq-hint').hidden),
      'בהרשמה: 5 אימונים לתוכנית של 4, בלי הסבר');
    const wide = await page.evaluate(() => [...document.querySelectorAll('#ob-step-4 *')].filter(e => {
      const r = e.getBoundingClientRect(); return r.width > 0 && (r.left < -1 || r.right > innerWidth + 1); }).length);
    want(wide === 0, wide + ' אלמנטים בשלב האחרון של ההרשמה חורגים מרוחב המסך');
    await page.click('#ob-next'); await page.waitForTimeout(600);
    const nu = await page.evaluate(() => {
      const u = JSON.parse(localStorage.getItem('pf_users') || '[]')[0] || {};
      return { loc: u.workout_location, eq: u.home_equipment, bar: u.pullup_bar, kb: u.kb_weights,
               key: window._getPlanKey(window.getActiveUser()),
               chin: window._resolvePlan(window.getActiveUser()).days.some(d => d.exercises.includes('chinupHome')) };
    });
    want(nu.loc === 'home' && nu.eq === 'kb' && nu.bar === 'no' && (nu.kb || []).join() === '12' && nu.key === 'home_kb4' && !nu.chin,
      'ההרשמה לא שמרה את מקום האימון, הציוד והמוט: ' + JSON.stringify(nu));

    // …and the first screen is the plan that was chosen, not the default one
    await page.evaluate(() => window.showPanel('push', null)); await page.waitForTimeout(250);
    want(await page.evaluate(() => document.querySelector('#panel-push .ex-table tbody tr[onclick] .ex-name-main')?.textContent.trim())
      === await page.evaluate(() => window.EX.doorRow && window.EX.kbGetUp.name), 'אחרי ההרשמה מוצגת תוכנית המכון עד שפותחים את האפליקציה מחדש');
    want(await page.evaluate(() => document.getElementById('tb-name')?.textContent) === 'נועה', 'אחרי ההרשמה הכותרת לא מציגה את השם');
    // the create button can be reached on a small phone
    await page.setViewportSize({ width: 360, height: 740 });
    await page.evaluate(() => { window.showOnboardingForNew(); });
    await page.fill('#ob-name', 'דן'); await page.fill('#ob-age', '40'); await page.fill('#ob-weight', '80'); await page.fill('#ob-height', '180');
    await page.click('#ob-next'); await page.locator('#ob-step-2 .goal-btn').first().click(); await page.click('#ob-next');
    await page.locator('#ob-step-3 .act-btn').first().click(); await page.click('#ob-next'); await page.waitForTimeout(150);
    await page.locator('.ob-loc-btn[data-loc="home"]').click(); await page.selectOption('#ob-home-equipment', 'kb'); await page.waitForTimeout(150);
    await page.locator('#ob-next').scrollIntoViewIfNeeded(); await page.waitForTimeout(150);
    const btn = await page.evaluate(() => { const r = document.getElementById('ob-next').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: innerHeight }; });
    want(btn.top >= 0 && btn.bottom <= btn.h, 'בטלפון קטן אי אפשר להגיע לכפתור "צור פרופיל": ' + JSON.stringify(btn));
    await page.setViewportSize({ width: 390, height: 844 });

    // ── session mode: one count, one record ──
    const mon5 = (() => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 35); return iso(d); })();
    await profile({}, { pf_meso_start: mon5 });
    want(await page.evaluate(() => window.currentWave(window._resolvePlan(window.getActiveUser())).label) === 'דילואד', 'הבדיקה לא הגיעה לשבוע הדילואד');
    await startGym('legs');
    const dlRows = await page.evaluate(() => ({ rows: document.querySelectorAll('.gym-set-row').length, label: document.querySelector('.gym-sets-label').textContent.trim(),
      table: document.querySelector('#panel-legs .ex-table tbody tr[onclick] .sets-cell').textContent.trim() }));
    want(dlRows.rows === 3 && dlRows.label === '3×10' && dlRows.table === '3×10',
      'בשבוע הדילואד הטבלה ומצב האימון לא מסכימים על מספר הסטים של הסווינג: ' + JSON.stringify(dlRows));
    await closeGym();
    // a mistyped set that is unticked leaves no record and no PR
    await profile({});
    await startGym('legs');
    await page.fill('#gym-sr-kg-0', '500'); await page.fill('#gym-sr-reps-0', '10');
    await page.click('#gym-chk-0'); await page.waitForTimeout(200);
    await page.click('#gym-chk-0'); await page.waitForTimeout(200);
    const typo = await page.evaluate(() => ({ log: JSON.parse(localStorage.getItem('pf_setlog2') || '{}').kbSwing || null, pr: window.getPRs().kbSwing || null }));
    want(!typo.log && !typo.pr, 'סט שסומן בטעות ובוטל נשאר ביומן או כשיא: ' + JSON.stringify(typo));
    // typed but not ticked survives going back and forth
    await page.fill('#gym-sr-kg-0', '16'); await page.fill('#gym-sr-reps-0', '10');
    await page.click('#gym-next'); await page.waitForTimeout(200); await page.click('#gym-prev'); await page.waitForTimeout(200);
    want(await page.evaluate(() => document.getElementById('gym-sr-kg-0').value) === '16', 'ערך שהוקלד ולא סומן נמחק במעבר בין מסכים');
    await closeGym();
    // walking to the end without doing anything is not a workout
    await profile({});
    await startGym('push');
    for (let i = 0; i < 6; i++) { if (await page.evaluate(() => getComputedStyle(document.getElementById('gym-next')).display !== 'none')) { await page.click('#gym-next'); await page.waitForTimeout(120); } }
    want(!(await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('proFit_log') || '{}')).some(d => d && d.__complete))),
      'אימון שלא סומן בו אף סט נספר כאימון שבוצע');
    await closeGym();
    // a get-up without the bell is logged
    await startGym('push');
    await page.fill('#gym-sr-reps-0', '1'); await page.click('#gym-chk-0'); await page.waitForTimeout(200);
    want(((await page.evaluate(() => JSON.parse(localStorage.getItem('pf_setlog2') || '{}').kbGetUp || []))[0]?.sets || []).some(x => x.reps === 1),
      'קימה טורקית בלי משקל, כמו שהתוכנית מורה, לא נשמרת');
    await closeGym();
    await profile({}, { pf_setlog2: { kbGetUp: [{ date: daysAgo(2), sets: [{ kg: 0, reps: 1 }, { kg: 0, reps: 1 }] }] } });
    want(await page.evaluate(() => window.prescribe('kbGetUp').kg) == null, 'אחרי קימות בלי משקל המרשם מציע קטלבל');
    // the swing stays at five reps for its first four sessions
    const sw = n => ({ date: daysAgo(n), sets: [1, 2, 3, 4, 5].map(() => ({ kg: 16, reps: 5 })) });
    await profile({}, { pf_setlog2: { kbSwing: [sw(2), sw(5)] } });
    want(await page.evaluate(() => window.prescribe('kbSwing').repHigh) === 5, 'באימון השלישי של סווינג היעד כבר עשר חזרות');
    await profile({}, { pf_setlog2: { kbSwing: [sw(2), sw(5), sw(7), sw(9)] } });
    want(await page.evaluate(() => window.prescribe('kbSwing').repHigh) === 10, 'אחרי ארבעה אימוני סווינג היעד לא עלה לעשר');
    // one long set does not earn the next bell; three stuck sessions give it back
    await profile({}, { pf_setlog2: { kbPress: [{ date: daysAgo(2), sets: [{ kg: 16, reps: 13 }] }] } });
    want(await page.evaluate(() => window.prescribe('kbPress').kg) === 16, 'סט בודד של 13 לחיצות הרוויח את הקטלבל הבא');
    const st3 = n => ({ date: daysAgo(n), sets: [{ kg: 20, reps: 3 }, { kg: 20, reps: 3 }, { kg: 20, reps: 2 }] });
    await profile({}, { pf_setlog2: { kbPress: [st3(2), st3(5), st3(7),
      { date: daysAgo(9), sets: [{ kg: 16, reps: 13 }, { kg: 16, reps: 9 }, { kg: 16, reps: 8 }, { kg: 16, reps: 8 }] }] } });
    want(await page.evaluate(() => window.prescribe('kbPress').kg) === 16, 'שלושה אימונים תקועים על קטלבל כבד מדי, ואין דרך חזרה');

    // ── a streak earned on the old days is not lost when the days change ──
    const lastDow = k => { const d = new Date(); do { d.setDate(d.getDate() - 1); } while (d.getDay() !== k); return iso(d); };
    const done = {}; [0, 1, 3, 4].forEach(k => { done[lastDow(k)] = { __complete: true }; });
    await profile({ home_equipment: 'none', workout_freq: 4 }, { proFit_log: done });
    const st = await page.evaluate(() => window.computeStreak());
    want(st >= 4, 'משתמש בית שהתאמן 4 פעמים בשבוע איבד את הרצף כשהימים השתנו: ' + st);

    // ── engine: gym lifts logged without a weight ──
    await profile({ workout_location: 'gym', workout_freq: 4 }, { pf_setlog2: { pullup: [
      { date: daysAgo(2), sets: [{ kg: 0, reps: 4 }, { kg: 0, reps: 4 }] }, { date: daysAgo(5), sets: [{ kg: 0, reps: 4 }, { kg: 0, reps: 4 }] }],
      benchPress: [{ date: daysAgo(2), sets: [{ kg: 0, reps: 8 }] }, { date: daysAgo(5), sets: [{ kg: 60, reps: 8 }, { kg: 60, reps: 7 }, { kg: 60, reps: 7 }, { kg: 60, reps: 6 }] }] } });
    const neg = await page.evaluate(() => ({ pull: window.prescribe('pullup').kg, bench: window.prescribe('benchPress').kg }));
    want(!(neg.pull < 0) && !(neg.pull > 0), 'מתח שנרשם בלי משקל קיבל מרשם של ' + neg.pull + ' ק״ג');
    want(neg.bench >= 60, 'לחיצת חזה שנרשמה פעם אחת בלי משקל איבדה את המשקל שלה: ' + neg.bench);

    // ── the four-day plan, after its hostile review ──
    await profile({ workout_freq: 4 });
    want(await page.evaluate(() => !window.swapCandidates('kbPress', []).includes('kbPushPress')),
      'פוש פרס מוצע כהחלפה ללחיצה כבר מהיום הראשון');
    const kb4 = await page.evaluate(() => window._resolvePlan(window.getActiveUser()).days.map(d => d.exercises));
    want(!kb4[2].includes('kbGetUp'), 'קימה טורקית בשני ימי העליון');
    want(kb4[1].indexOf('kbSplitSquat') >= 0 && kb4[1].indexOf('kbSplitSquat') < kb4[1].indexOf('kbSingleLegRdl'),
      'הסקוואט הבולגרי בא אחרי הדדליפט על רגל אחת, בסוף האימון');
    want(await page.evaluate(() => !/עושים את הבא בתור/.test(window.WORKOUT_PLANS.home_kb4.progression)),
      'התוכנית עדיין אומרת לעשות את האימון הבא בתור, מה שיוצר שני ימי סווינג רצופים');
    want(await page.evaluate(() => !/עד שבעה/.test(window.WORKOUT_PLANS.home_kb4.progression + window.EX.kbSwing.progNote)),
      'הטקסט מבטיח עד שבעה סטי סווינג, והאפליקציה לא מאפשרת יותר מחמישה');
    // the gym superset note does not show on the fourth day
    await page.evaluate(() => window.showPanel('arms', null)); await page.waitForTimeout(200);
    want(await page.evaluate(() => ![...document.querySelectorAll('#panel-arms *')].some(e =>
      e.offsetParent && e.children.length === 0 && /בצע את שני התרגילים ברצף בלי מנוחה/.test(e.textContent))),
      'ביום הרביעי מופיעה הערת סופרסט של המכון שאומרת בלי מנוחה');
    want(await page.evaluate(() => [...document.querySelectorAll('#panel-arms .dw-more summary')].some(x => x.textContent === 'מתי עוצרים')),
      'אין כרטיס "מתי עוצרים" ביום האימון');
    // moving between three and four days keeps the block
    await profile({ workout_freq: 3 }, { pf_meso_start: daysAgo(15) });
    const wk = await page.evaluate(() => window.currentWave(window._resolvePlan(window.getActiveUser())).week);
    await page.evaluate(() => {
      window.showPanel('settings', null);
      document.getElementById('sf-workout-freq').value = '4';
      window._syncHomeEq(); window.saveSettingsForm();
    });
    await page.waitForTimeout(400);
    const after4 = await page.evaluate(() => ({ key: window._getPlanKey(window.getActiveUser()), week: window.currentWave(window._resolvePlan(window.getActiveUser())).week }));
    want(after4.key === 'home_kb4' && after4.week === wk && wk > 1, 'מעבר בין 3 ל-4 אימוני קטלבל החזיר את המחזור לשבוע 1: ' + JSON.stringify(after4) + ' היה ' + wk);
    // a new block starts on Sunday, the first day of the strip
    await page.evaluate(() => { localStorage.removeItem('pf_meso_start'); });
    want(await page.evaluate(() => new Date(window._mesoStart() + 'T00:00:00').getDay()) === 0, 'מחזור חדש מתחיל ביום שני ולא ביום ראשון');
    // without a bar, the warm-up does not send anyone to hang from it
    await profile({ workout_freq: 4, pullup_bar: 'no' });
    await page.evaluate(() => window.showPanel('push', null)); await page.waitForTimeout(200);
    want(await page.evaluate(() => ![...document.querySelectorAll('#panel-push .dw-warm li')].some(l => /תלייה מהמוט/.test(l.textContent))
      && !/מתח/.test(window._resolvePlan(window.getActiveUser()).days[0].supersets[0].note)),
      'בלי מוט מתח, החימום והערות הזוג עדיין מדברים על מתח');
    // the exercise window does not store rows that were left empty
    await profile({});
    await page.evaluate(() => window.openModal('kbRow')); await page.waitForTimeout(250);
    await page.fill('#msl-kbRow-kg-1', '16'); await page.fill('#msl-kbRow-reps-1', '10');
    await page.evaluate(() => document.querySelector('.msl-save-btn').click()); await page.waitForTimeout(250);
    const rowLog = await page.evaluate(() => (JSON.parse(localStorage.getItem('pf_setlog2') || '{}').kbRow || [])[0]?.sets || []);
    want(rowLog.length === 1 && rowLog[0].kg === 16, 'חלון התרגיל שמר שורות ריקות כסטים: ' + JSON.stringify(rowLog));
    await page.evaluate(() => window.closeModal());

    // ── what the engine knows is on the screen, readable and reachable ──
    const pressLog = JSON.stringify({ kbPress: [
      { date: daysAgo(3), sets: [16, 16, 16, 16].map((kg, i) => ({ kg, reps: [8, 8, 7, 6][i], i })) },
      { date: daysAgo(7), sets: [16, 16, 16, 16].map((kg, i) => ({ kg, reps: [7, 6, 6, 5][i], i })) }] });
    await profile({ workout_freq: 4 }, { pf_setlog2: pressLog });
    await page.evaluate(() => window.showPanel('push', null)); await page.waitForTimeout(250);
    const card = await page.evaluate(() => {
      const sm = document.querySelector('#panel-push .dw-more summary');
      const body = getComputedStyle(document.querySelector('#panel-push .day-wave') || document.body);
      return { rir: document.querySelector('#panel-push .dw-rir').textContent,
        panel: document.getElementById('panel-push').innerText,
        sumColor: getComputedStyle(sm).color, noteColor: getComputedStyle(document.querySelector('#panel-push .dw-note')).color,
        chev: parseFloat(getComputedStyle(sm, '::after').width) };
    });
    want(/ברזרבה/.test(card.rir) && !/RIR/.test(card.panel), 'כרטיס היום מציג את הקיצור RIR בלי לומר מה הוא: ' + card.rir);
    want(card.sumColor !== card.noteColor && card.chev >= 6, 'שורות החימום, ההתקדמות והעצירה נראות כמו טקסט אפור בלי חץ');
    await page.evaluate(() => window.openModal('kbPress')); await page.waitForTimeout(300);
    const mod = await page.evaluate(() => ({
      tgt: (document.querySelector('#m-target .gym-target-val') || {}).textContent || '',
      goal: !!document.querySelector('#m-target .kb-goal'),
      ph: document.getElementById('msl-kbPress-kg-1').placeholder,
      cat: document.getElementById('m-hero-cat').textContent,
      tgtTop: document.querySelector('#m-target').getBoundingClientRect().top, demoTop: document.getElementById('m-demo').getBoundingClientRect().top,
    }));
    want(/16/.test(mod.tgt) && mod.goal, 'חלון התרגיל לא מציג את היעד של היום ואת הדרך לקטלבל הבא: ' + JSON.stringify(mod));
    want(mod.tgtTop < mod.demoTop, 'היעד של היום מופיע מתחת לסרטונים');
    want(mod.ph === '16', 'שדה המשקל בחלון התרגיל לא מציע את משקל היעד: ' + mod.ph);
    want(!/^יום/.test(mod.cat), 'חלון התרגיל קורא לשריר "יום": ' + mod.cat);
    // one sweep of the exercise window and of both session screens: nothing
    // under 12px, no control under 44px tall, every control has a name
    const sweep = sel => page.evaluate(sel => {
      const bad = [];
      document.querySelectorAll(sel + ' *').forEach(el => {
        if (!el.offsetParent) return;
        const nm = (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : el.tagName.toLowerCase());
        if ([...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1) && parseFloat(getComputedStyle(el).fontSize) < 11.9) bad.push('קטן ' + nm);
        if (el.matches('button,a[href],summary,select,input:not([type=checkbox])')) {
          const b = el.getBoundingClientRect();
          if (b.height && b.height < 43.5) bad.push('נמוך ' + nm + ' ' + Math.round(b.height));
          if (!((el.textContent || '').trim() || el.getAttribute('aria-label'))) bad.push('בלי שם ' + nm);
        }
      });
      return [...new Set(bad)];
    }, sel);
    let swp = await sweep('.modal');
    want(!swp.length, 'חלון התרגיל: ' + swp.join(', '));
    await page.evaluate(() => window.closeModal()); await page.waitForTimeout(300);
    swp = await sweep('#panel-push');
    want(!swp.length, 'מסך יום האימון: ' + swp.join(', '));
    await startGym('push');
    swp = await sweep('.gym-overlay');
    want(!swp.length, 'מצב אימון, תרגיל בודד: ' + swp.join(', '));
    want(await page.evaluate(() => /ספירה בקול/.test(document.getElementById('gym-tempo-btn').textContent)), 'הכפתור "קצב כבוי" לא מסביר מה הוא עושה');
    await page.click('#gym-tempo-btn'); await page.waitForTimeout(100);
    want(await page.evaluate(() => { const b = document.getElementById('gym-tempo-btn'); return /ספירה בקול: פועלת/.test(b.textContent) && b.getAttribute('aria-pressed') === 'true'; }),
      'אחרי הפעלה, כפתור הספירה בקול לא אומר שהוא פועל');
    await page.click('#gym-tempo-btn'); await page.waitForTimeout(100);
    await page.click('#gym-chk-0'); await page.waitForTimeout(200);
    want(await page.evaluate(() => document.getElementById('gym-chk-0').getAttribute('aria-pressed')) === 'true', 'כפתור סימון הסט לא מדווח לקורא מסך שהסט סומן');
    await page.click('#gym-chk-0'); await page.waitForTimeout(200);
    await page.click('#gym-next'); await page.waitForTimeout(300);
    swp = await sweep('.gym-overlay');
    want(!swp.length, 'מצב אימון, זוג: ' + swp.join(', '));
    const tw = await page.evaluate(() => [...document.querySelectorAll('.gym-body .gym-target')].map(t => Math.round(t.getBoundingClientRect().width)));
    want(tw.length === 2 && tw[0] === tw[1], 'שני כרטיסי היעד של הזוג ברוחב שונה: ' + tw.join('/'));
    await closeGym();

    // ── round two: the brain is where the decisions are made ──
    await profile({ workout_freq: 4 });
    const first = await page.evaluate(() => ['kbPress', 'kbGobletSquat', 'kbGetUp', 'kbSwing'].map(k => { const r = window.prescribe(k); return [r.kg, r.reason]; }));
    want(first[0][0] === 16 && /16/.test(first[0][1]) && first[1][0] === 20 && first[2][0] == null && first[3][0] === 20,
      'אימון ראשון עם שני קטלבלים: לא נאמר איזה מהם להרים: ' + JSON.stringify(first));
    await profile({ workout_freq: 4, kb_weights: [12] });
    want(await page.evaluate(() => window.prescribe('kbGobletSquat').kg) === 12, 'אימון ראשון עם קטלבל אחד: המשקל שלו לא מוצע');
    await profile({ workout_freq: 4 }, { pf_setlog2: pressLog });
    await page.setViewportSize({ width: 360, height: 740 });
    await page.evaluate(() => window.showPanel('dashboard', null)); await page.waitForTimeout(300);
    const dash = await page.evaluate(() => ({ wave: (document.querySelector('.hero-wave-chip') || {}).textContent || '',
      chips: [...document.querySelectorAll('#dash-week-row .dash-day-chip')].map(c => { const b = c.getBoundingClientRect(); return b.width > 20 && b.left >= 0 && b.right <= innerWidth; }) }));
    want(/שבוע/.test(dash.wave), 'מסך הבית לא אומר באיזה שבוע במחזור נמצאים');
    want(dash.chips.length === 7 && dash.chips.every(Boolean), 'רצועת השבוע במסך הבית נחתכת בקצה המסך: ' + JSON.stringify(dash.chips));
    await page.evaluate(() => window.showPanel('schedule', null)); await page.waitForTimeout(300);
    const wb = await page.evaluate(() => [...document.querySelectorAll('.week-bar .day-cell')].map(c => {
      const b = c.getBoundingClientRect();
      const cut = [...c.querySelectorAll('.dc-name,.dc-type')].some(e => e.offsetParent && (e.scrollWidth > e.clientWidth + 1 || parseFloat(getComputedStyle(e).fontSize) < 11.9));
      return b.width > 20 && b.left >= 0 && b.right <= innerWidth && !cut && c.innerText.trim().length > 0; }));
    want(wb.length === 7 && wb.every(Boolean), 'בלוח השבועי שמות הימים או האימונים נחתכים או קטנים מדי: ' + JSON.stringify(wb));
    await page.evaluate(() => window.showPanel('push', null)); await page.waitForTimeout(300);
    const dayp = await page.evaluate(() => {
      const row = [...document.querySelectorAll('#panel-push .ex-table tbody tr[onclick]')].find(r => /לחיצת כתף/.test(r.textContent));
      const btn = document.querySelector('#panel-push .gym-mode-btn'), wave = document.querySelector('#panel-push .day-wave');
      return { tgt: (row.querySelector('.ex-tgt') || {}).textContent || '', btnTop: btn.getBoundingClientRect().top, waveTop: wave.getBoundingClientRect().top,
        resetIn: !!document.querySelector('#panel-push .dw-more .dw-reset'), resetOut: !!document.querySelector('#panel-push .day-wave > .dw-reset'),
        dash: [...document.querySelectorAll('#panel-push .rest-cell')].some(c => c.textContent.trim() === '—') };
    });
    want(/16/.test(dayp.tgt), 'שורת התרגיל ביום האימון לא אומרת איזה משקל להרים: ' + dayp.tgt);
    want(dayp.btnTop < dayp.waveTop, 'כפתור התחלת האימון נדחק מתחת לכרטיס המחזור');
    want(dayp.resetIn && !dayp.resetOut, 'כפתור איפוס המחזור גלוי בכרטיס היום, ליד כפתור ההתחלה');
    want(!dayp.dash, 'בשורת התרגיל מופיע קו בודד במקום זמן מנוחה');
    // keyboard: a row opens with Enter and closing returns to it
    await page.focus('#panel-push .ex-table tbody tr[onclick]');
    await page.keyboard.press('Enter'); await page.waitForTimeout(350);
    const kOpen = await page.evaluate(() => document.getElementById('modal-overlay').classList.contains('open'));
    const mord = await page.evaluate(() => ({ cols: !!document.querySelector('.msl-cols'),
      altLast: !!(document.getElementById('m-setlog-section').compareDocumentPosition(document.getElementById('m-alt-wrap')) & 4),
      pill: getComputedStyle(document.querySelector('.info-pill strong')).color }));
    await page.keyboard.press('Escape'); await page.waitForTimeout(400);
    const kBack = await page.evaluate(() => document.activeElement.tagName);
    want(kOpen && kBack === 'TR', 'שורת תרגיל לא נפתחת במקלדת, או שהמיקוד לא חוזר אליה בסגירה: ' + kOpen + ' ' + kBack);
    want(mord.cols && mord.altLast, 'חלון התרגיל: אין כותרות לשדות הרישום, או ש"החלף תרגיל" לפני הרישום');
    want(!/255, 90, 82|255, 107, 107/.test(mord.pill) && mord.pill !== 'rgb(255, 0, 0)', 'נתוני התרגיל (מנוחה, עצימות) צבועים באדום של שגיאה: ' + mord.pill);
    // a pair at 360: the first boxes are on the first screen, the plan's rest
    // is one of the timer's choices, and the next set stays in sight
    await startGym('push');
    await page.click('#gym-next'); await page.waitForTimeout(400);
    const pv = await page.evaluate(() => { const i = document.getElementById('gym-p-chk-0-a').getBoundingClientRect(); const f = document.querySelector('.rpe-wrap').getBoundingClientRect(); return [Math.round(i.bottom), Math.round(f.top)]; });
    want(pv[0] <= pv[1], 'בזוג, שדות הסבב הראשון מתחת לקו המסך בטלפון צר: ' + pv.join('/'));
    await page.fill('#gym-p-reps-0-a', '5'); await page.click('#gym-p-chk-0-a'); await page.waitForTimeout(200);
    await page.fill('#gym-p-kg-0-b', '16'); await page.fill('#gym-p-reps-0-b', '8'); await page.click('#gym-p-chk-0-b'); await page.waitForTimeout(900);
    const rt = await page.evaluate(() => { const n = document.querySelector('#gym-body .gym-check:not(.done)').getBoundingClientRect(); const z = document.getElementById('gym-rest-timer').getBoundingClientRect();
      const h = document.querySelector('.gym-header').getBoundingClientRect();
      return { chips: [...document.querySelectorAll('.grt-presets button')].filter(b => b.offsetParent).map(b => b.textContent + (b.classList.contains('active') ? '*' : '')), seen: n.top >= h.bottom - 1 && n.bottom <= z.top + 1 }; });
    want(rt.chips.includes('1:45*') && rt.chips.length === 4, 'המנוחה של התוכנית (1:45) אינה אחת מאפשרויות הטיימר: ' + rt.chips.join(' '));
    want(rt.seen, 'אחרי סימון סט, הסט הבא מוסתר מאחורי טיימר המנוחה');
    await closeGym();
    await page.setViewportSize({ width: 390, height: 844 });

    return { skipped: false, checks, problems, errors };
  } finally {
    await browser.close();
    server.close();
  }
}
