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
    for (const eq of ['none', 'band', 'kb', 'kb_start']) {
      for (const freq of [4, 5, 6]) {
        await profile({ home_equipment: eq, workout_freq: freq });
        const dows = await page.evaluate(() => window._resolvePlan(window.getActiveUser()).dows);
        const adjacent = dows.some((d, i) => i && d - dows[i - 1] === 1);
        want(dows.length === 3 && !adjacent,
          'ציוד ' + eq + ' עם ' + freq + ' אימונים בשבוע: נקבעו ימים ' + dows.join(',') + ' — תוכנית לכל הגוף בימים רצופים');
      }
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
    want(nb[0].ex[1] === 'doorRow' && nb[0].pairs[0][0] === 'doorRow' && nb[1].ex[1] === 'doorRow' && nb[1].pairs[0][0] === 'doorRow',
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
      document.getElementById('sf-home-equipment').value = 'kb';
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
    want(await page.evaluate(() => !document.getElementById('ob-freq-hint').hidden),
      'בהרשמה: 4 אימונים לתוכנית של 3, בלי הסבר');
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
    want(nu.loc === 'home' && nu.eq === 'kb' && nu.bar === 'no' && (nu.kb || []).join() === '12' && nu.key === 'home_kb3' && !nu.chin,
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
    await startGym('pull');
    const dlRows = await page.evaluate(() => ({ rows: document.querySelectorAll('.gym-set-row').length, label: document.querySelector('.gym-sets-label').textContent.trim(),
      table: document.querySelector('#panel-pull .ex-table tbody tr[onclick] .sets-cell').textContent.trim() }));
    want(dlRows.rows === 3 && dlRows.label === '3×10' && dlRows.table === '3×10',
      'בשבוע הדילואד הטבלה ומצב האימון לא מסכימים על מספר הסטים של הסווינג: ' + JSON.stringify(dlRows));
    await closeGym();
    // a mistyped set that is unticked leaves no record and no PR
    await profile({});
    await startGym('pull');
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

    return { skipped: false, checks, problems, errors };
  } finally {
    await browser.close();
    server.close();
  }
}
