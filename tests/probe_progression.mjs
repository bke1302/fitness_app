// Does the engine ever actually add weight to the bar?
//
// This is the check that did not exist, which is why the answer was "no" for
// 61 of the 84 loadable exercises in the plans and nobody noticed for months.
// `prescribe()` had no test of any kind: the audits read the catalogue, the
// unit tests read calcNutrition, and the render probes only asked whether a
// day drew itself.
//
// The failure it guards is not a crash and not a wrong number on screen — it
// is a plan that quietly stops progressing. The only way to see that is to
// play a block forward, so this drives the real engine in a real browser off
// real pf_setlog2 history. Each simulated week: ask prescribe() what to do,
// have a modelled trainee do it, write the session back to the log, advance a
// week. The trainee is cooperative — on every set they do the lesser of what
// the card asked for and what their strength allows (Epley) — so if they never
// reach a heavier bar, that is the engine's doing and not theirs.
import { launch, available } from './pw.mjs';
import { serve } from './serve.mjs';

const WEEKS = 20;
const GROWTH = 0.007;   // 1RM per week for the improving trainee

// key, starting load, starting 1RM, weekly strength gain.
// The loads are chosen to sit under each exercise's old refusal threshold
// (step × 20 — 100kg for the squat and deadlift, 50kg for most of the
// catalogue, 40kg for dumbbells), because that is where the engine used to
// stop. A trainee already above it never saw the bug.
const IMPROVING = [
  ['squat', 80, 110], ['benchPress', 60, 82], ['deadlift', 100, 140],
  ['ohp', 40, 55], ['lateralRaise', 10, 18], ['legExt', 45, 70],
  ['triPushdown', 30, 48], ['bentRow', 60, 85], ['legPress', 120, 170],
  ['cableRow', 50, 72], ['inclineBench', 50, 70], ['legCurl', 35, 52],
];
// Not getting stronger. These must be backed off, not pushed — the backoff
// rule is the thing most easily broken by unblocking the jump.
const FLAT = [['squat', 90, 108], ['triPushdown', 35, 47]];

export async function progressionProbe() {
  if (!await available()) return { skipped: true, checks: 0, problems: [], errors: [] };
  const server = await serve();
  const port = server.address().port;
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [], problems = [];
  page.on('pageerror', e => errors.push('PAGE: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });

  try {
    await page.goto('http://localhost:' + port + '/index.html', { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('pf_users', JSON.stringify([{
        id: 'u1', name: 'sim', weight: 78, height: 178, age: 31, gender: 'm', activity: 1.55,
        goal: 'lean_bulk', workout_freq: 4, workout_split: '4ant', workout_location: 'gym', meal_count: 5,
      }]));
      localStorage.setItem('pf_active_user_id', 'u1');
      localStorage.setItem('pf_onboarded', '1');
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(400);

    const run = subjects => page.evaluate(async ([subjects, weeks, growth]) => {
      const repsAt = (oneRM, kg) => Math.max(0, Math.min(30, Math.floor(30 * (oneRM / kg - 1))));
      const dayKey = back => {
        const d = new Date(); d.setDate(d.getDate() - back);
        const p = x => String(x).padStart(2, '0');
        return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
      };
      const out = [];
      for (const [key, kg0, rm0] of subjects) {
        const ex = window.EX[key] || {};
        const range = window._repRange(ex);
        let oneRM = rm0, kg = kg0, states = {};
        const log = {};
        log[key] = [{ date: dayKey(7), sets: Array.from({ length: 3 }, () => ({ kg: kg0, reps: range.max })) }];
        localStorage.setItem('pf_setlog2', JSON.stringify(log));
        for (let w = 1; w <= weeks; w++) {
          const p = window.prescribe(key);
          const askKg = p.kg == null ? kg : p.kg;
          const did = Math.max(1, Math.min(p.repHigh || range.max, repsAt(oneRM, askKg)));
          states[p.state] = 1;
          kg = askKg;
          const cur = JSON.parse(localStorage.getItem('pf_setlog2') || '{}');
          const arr = (cur[key] || []).slice();
          arr.unshift({ date: dayKey(0), sets: Array.from({ length: 3 }, () => ({ kg: askKg, reps: did })) });
          cur[key] = arr.slice(0, 12).map((e, i) => ({ ...e, date: dayKey(i * 7 + 1) }));
          localStorage.setItem('pf_setlog2', JSON.stringify(cur));
          oneRM *= 1 + growth;
        }
        out.push({ key, step: window._loadStep(ex), kg0, kgEnd: kg, states: Object.keys(states) });
      }
      return out;
    }, [subjects, WEEKS, subjects === FLAT ? 0 : GROWTH]);

    // ── a trainee who gets stronger must end up lifting more ────────────────
    const up = await run(IMPROVING);
    for (const r of up) {
      if (!r.step) continue;   // bodyweight and bands progress on reps by design
      if (r.kgEnd <= r.kg0)
        problems.push(r.key + ': ' + WEEKS + ' weeks of a trainee gaining ' +
          (GROWTH * 100).toFixed(1) + '%/week and the bar never moved off ' + r.kg0 + 'kg' +
          (r.states.includes('addreps') ? ' — stuck in addreps, the widened range has no exit' : ''));
    }

    // ── and a trainee who does not must not be pushed ───────────────────────
    const flat = await run(FLAT);
    for (const r of flat) {
      if (r.kgEnd > r.kg0)
        problems.push(r.key + ' (no strength gain): the engine still added weight, ' +
          r.kg0 + ' → ' + r.kgEnd + 'kg. The backoff rule is not firing.');
      if (!r.states.includes('backoff'))
        problems.push(r.key + ' (no strength gain): never backed off in ' + WEEKS +
          ' weeks — states seen: ' + r.states.join(','));
    }
    // ── across block boundaries, where the deload lives ─────────────────────
    // Everything above runs in week 1 of the block, because _mesoStart()
    // defaults to this Monday. That left the deload entirely uncovered — and
    // the deload is where two opposite failures live: the week telling the
    // trainee to add weight, and the fix for that quietly making the deload
    // session the next block's baseline so every cycle restarts lighter.
    const blocks = await page.evaluate(async ([weeks, growth]) => {
      const repsAt = (oneRM, kg) => Math.max(0, Math.min(30, Math.floor(30 * (oneRM / kg - 1))));
      const p2 = x => String(x).padStart(2, '0');
      const dayKey = back => {
        const d = new Date(); d.setDate(d.getDate() - back);
        return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
      };
      const out = [];
      for (const [key, kg0, rm0] of [['squat', 80, 110], ['benchPress', 60, 82], ['legExt', 45, 70]]) {
        const ex = window.EX[key] || {};
        const range = window._repRange(ex);
        let oneRM = rm0, kg = kg0;
        const log = {};
        log[key] = [{ date: dayKey(7), sets: Array.from({ length: 3 }, () => ({ kg: kg0, reps: range.max })) }];
        localStorage.setItem('pf_setlog2', JSON.stringify(log));
        const weekly = [];
        for (let w = 1; w <= weeks; w++) {
          // Move the block anchor so the wave advances a week each iteration.
          localStorage.setItem('pf_meso_start', dayKey((w - 1) * 7));
          const wv = window.currentWave(window._resolvePlan(window.getActiveUser()));
          const p = window.prescribe(key);
          const askKg = p.kg == null ? kg : p.kg;
          const did = Math.max(1, Math.min(p.repHigh || range.max, repsAt(oneRM, askKg)));
          weekly.push({ w, label: wv && wv.label, kg: askKg, state: p.state });
          kg = askKg;
          const cur = JSON.parse(localStorage.getItem('pf_setlog2') || '{}');
          const arr = (cur[key] || []).slice();
          arr.unshift({ date: dayKey(0), sets: Array.from({ length: 3 }, () => ({ kg: askKg, reps: did })) });
          cur[key] = arr.slice(0, 12).map((e, i) => ({ ...e, date: dayKey(i * 7 + 1) }));
          localStorage.setItem('pf_setlog2', JSON.stringify(cur));
          oneRM *= 1 + growth;
        }
        out.push({ key, kg0, weekly });
      }
      localStorage.removeItem('pf_meso_start');
      return out;
    }, [24, GROWTH]);

    for (const r of blocks) {
      const deloads = r.weekly.filter(x => x.label === 'דילואד');
      const pushes = r.weekly.filter(x => x.label !== 'דילואד');
      // The deload must actually be lighter than the week before it.
      for (const d of deloads) {
        const before = r.weekly[r.weekly.findIndex(x => x.w === d.w) - 1];
        if (before && d.kg >= before.kg)
          problems.push(r.key + ': the deload in week ' + d.w + ' prescribes ' + d.kg +
            'kg against ' + before.kg + 'kg the week before — the recovery week is not lighter');
        if (d.state !== 'deload')
          problems.push(r.key + ': week ' + d.w + ' is a deload week but the card state is "' + d.state + '"');
      }
      // And the deload must not drag the block down: each block's working weeks
      // must start at least as heavy as the previous block's did.
      const firsts = r.weekly.filter(x => x.label === 'צבירה').map(x => x.kg);
      for (let i = 1; i < firsts.length; i++)
        if (firsts[i] < firsts[i - 1])
          problems.push(r.key + ': block ' + (i + 1) + ' opens at ' + firsts[i] + 'kg after block ' +
            i + ' opened at ' + firsts[i - 1] + 'kg — the deload became the new baseline');
      if (!deloads.length) problems.push(r.key + ': no deload week appeared in 24 weeks');
      if (pushes[pushes.length - 1].kg <= r.kg0)
        problems.push(r.key + ': 24 weeks across six blocks and the load never rose above ' + r.kg0 + 'kg');
    }

    // ── kettlebells: a bell is not a plate ─────────────────────────────────
    // What the plate arithmetic cannot promise and _prescribeKb does: the next
    // bell arrives only when the reps on this one predict it can be lifted,
    // the engine never names a bell the lifter does not own, and the deload
    // keeps the bell — 60% of a 16 kg bell is a bell nobody has.
    //
    // Reloads, because getActiveUser caches the profile and only saveUsers
    // clears it: written straight to storage, the bells would not be seen and
    // every check below would run against the previous profile.
    const setOwned = async owned => {
      await page.evaluate(owned => {
        const u = JSON.parse(localStorage.getItem('pf_users'));
        u[0].workout_location = 'home'; u[0].home_equipment = 'kb'; u[0].workout_freq = 3; u[0].workout_split = null;
        if (owned) u[0].kb_weights = owned; else delete u[0].kb_weights;
        localStorage.setItem('pf_users', JSON.stringify(u));
        localStorage.removeItem('pf_meso_start');
      }, owned);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(300);
    };
    const KB = [['kbPress', 16, 21.5], ['kbRow', 16, 23], ['kbGobletSquat', 16, 24]];

    await setOwned(null);                      // never said: the sizes on the shelf
    const kbUp = await run(KB);
    for (const r of kbUp) {
      if (r.kgEnd !== 20)
        problems.push(r.key + ': a trainee gaining strength for ' + WEEKS + ' weeks should be on the 20 kg bell, is on ' + r.kgEnd);
      if (r.states.includes('backoff'))
        problems.push(r.key + ': backed off a trainee who was improving — landing under the range on a new bell is expected');
    }
    await setOwned([16]);                      // one bell, and that is all
    const kbOne = await run(KB);
    for (const r of kbOne)
      if (r.kgEnd !== r.kg0)
        problems.push(r.key + ': the lifter owns only a 16 kg bell and was prescribed ' + r.kgEnd + 'kg');

    // One prescription from a hand-written history. Sessions newest first;
    // each is [[kg, reps], ...] or { deload, sets }. `week` moves the block.
    const rx = (key, sessions, week) => page.evaluate(([key, sessions, week]) => {
      const p2 = x => String(x).padStart(2, '0');
      const dk = b => { const d = new Date(); d.setDate(d.getDate() - b);
        return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); };
      const log = {};
      log[key] = sessions.map((s, i) => {
        const sets = (Array.isArray(s) ? s : s.sets).map(([kg, reps]) => ({ kg, reps }));
        const rec = { date: dk((i + 1) * 7), sets };
        if (!Array.isArray(s) && s.deload) rec.deload = true;
        return rec;
      });
      localStorage.setItem('pf_setlog2', JSON.stringify(log));
      localStorage.setItem('pf_meso_start', dk(((week || 1) - 1) * 7));
      const p = window.prescribe(key);
      const sets = window.setsToday(window.EX[key]);
      const rec = window._sessionRec('x', []);
      localStorage.removeItem('pf_meso_start');
      return { kg: p.kg, state: p.state, hi: p.repHigh, lo: p.repLow, reason: p.reason, sets, flagged: !!rec.deload };
    }, [key, sessions, week || 1]);
    const say = (name, r) => name + ' — got ' + r.kg + 'kg / ' + r.state + ' / reps to ' + r.hi + ' / "' + r.reason + '"';
    const expect = (cond, name, r) => { if (!cond) problems.push('kettlebell: ' + say(name, r)); };
    const x4 = (kg, reps) => [[kg, reps], [kg, reps], [kg, reps], [kg, reps]];
    let r;

    await setOwned([16, 20]);
    r = await rx('kbPress', [[[16, 13], [16, 8], [16, 8], [16, 8]]]);
    expect(r.kg === 20 && r.state === 'up', 'press 13/8/8/8 with the 16 must earn the 20', r);
    r = await rx('kbPress', [x4(16, 12)]);
    expect(r.kg === 16 && r.state === 'addreps' && r.hi === 13, 'press 4×12 is one rep short of the bar, which is 13', r);
    r = await rx('kbPress', [x4(16, 6)]);
    expect(r.kg === 16 && r.state === 'beat', 'press 4×6 is inside the range: same bell, beat the reps', r);
    // The deload must not become the baseline: the bell earned in week 3 is
    // still earned in week 5.
    r = await rx('kbPress', [{ deload: true, sets: [[16, 5], [16, 5]] }, [[16, 13], [16, 8], [16, 8], [16, 8]]]);
    expect(r.kg === 20 && r.state === 'up', 'a deload session must not erase a bell already earned', r);
    // Two sessions under the range with no rep gained: back to the bell below…
    r = await rx('kbPress', [x4(20, 3), x4(20, 3)]);
    expect(r.kg === 16 && r.state === 'backoff', 'stalled twice under the range with a lighter bell owned', r);
    // …unless those are the first sessions on a bell just earned.
    r = await rx('kbPress', [x4(20, 3), x4(20, 3), [[16, 13], [16, 8], [16, 8], [16, 8]]]);
    expect(r.kg === 20 && r.state !== 'backoff', 'landing under the range on a new bell is not a stall', r);
    // Week 4: same bell, bottom of the range, half the sets, and the session is flagged.
    // This plan deloads in its sixth week, not its fourth.
    r = await rx('kbPress', [x4(16, 7)], 4);
    expect(r.state !== 'deload' && r.sets === 4 && !r.flagged, 'week 4 of the kettlebell plan is a working week with the usual sets', r);
    r = await rx('kbPress', [x4(16, 7)], 6);
    expect(r.kg === 16 && r.state === 'deload' && r.hi === r.lo && r.sets === 2 && r.flagged,
      'deload week keeps the bell, halves the sets, and marks the session', r);
    r = await rx('kbPress', [x4(16, 7)], 2);
    expect(!r.flagged, 'a working week must not be marked as a deload', r);

    await setOwned([16, 24]);                  // the next bell is +50%
    r = await rx('kbPress', [x4(16, 20)]);
    expect(r.kg === 16 && r.state === 'addreps' && /20 ק״ג/.test(r.reason),
      'no number of reps with a 16 earns a 24; the reason must name the 20 in between', r);
    await setOwned([8, 16]);                   // +100%
    r = await rx('kbPress', [x4(8, 20)]);
    expect(r.kg === 8 && r.state !== 'up', 'twenty presses with 8 kg must not send anyone overhead with 16', r);
    await setOwned([12, 16]);                  // nothing is sold between these
    r = await rx('kbCurl', [[[12, 15], [12, 15], [12, 15]]]);
    expect(r.kg === 12 && !/יגשר/.test(r.reason), 'there is no bell between 12 and 16 to recommend', r);
    // A mixed session: two easy sets with the 16, then one with the 20. Read
    // together, the eighteen reps with the 16 would stand in for the 20 and
    // earn the 24; only the set done with the 20 may speak for the 20.
    await setOwned([16, 20, 24]);
    r = await rx('kbRow', [[[16, 18], [16, 18], [20, 12]]]);
    expect(r.kg === 20, 'sets done with the 16 must not earn the 24', r);
    await setOwned([16]);                      // logged a bell that is not theirs
    r = await rx('kbPress', [x4(20, 6)]);
    expect(r.kg === 16, 'a logged 20 must not be prescribed to someone who marked only the 16', r);
    r = await rx('kbPress', [x4(16, 12)]);
    expect(r.kg === 16 && r.state === 'addreps', 'nothing heavier owned: reps, never a bell', r);

    // Ten crisp swings stay ten, in every week of the block.
    await setOwned([16, 20]);
    // (four sessions of history: the first four are held at five reps a set)
    const sw10 = [[16, 10], [16, 10], [16, 10], [16, 10], [16, 10]];
    r = await rx('kbSwing', [sw10, sw10, sw10, sw10], 2);
    expect(r.kg === 16 && r.hi === 10 && r.state === 'beat' && r.sets === 5,
      'a swing is never pushed on reps, load or an automatic extra set', r);
    r = await rx('kbGetUp', [[[16, 1], [16, 1], [16, 1]]], 3);
    expect(r.kg === 16 && r.hi === 1 && r.sets === 3 && !/מקצרים/.test(r.reason),
      'a get-up is never told to cut its rest', r);

    // First session ever: a bell lifter is not told to "find a weight", and
    // the get-up starts with no bell at all.
    r = await rx('kbGetUp', []);
    expect(r.state === 'calibrate' && /בלי משקל/.test(r.reason), 'the first get-up is unloaded', r);
    r = await rx('kbPress', []);
    expect(r.state === 'calibrate' && !/מצא משקל/.test(r.reason), 'a first kettlebell session does not ask to pick a weight', r);
    // Bodyweight lifts are logged at zero load and must still have a history.
    r = await rx('pushup', [[[0, 12], [0, 11], [0, 10], [0, 9]]]);
    expect(r.state !== 'calibrate', 'push-ups logged by reps alone must count as a session', r);
    r = await rx('pushup', [[[0, 20], [0, 20], [0, 20], [0, 20]]]);
    expect(r.state === 'addreps' && !r.kg, 'push-ups at the top of the range ask for reps, never for load', r);

    // And the catalogue offers a beginner the deadlift, not the clean, for a swing.
    const swaps = await page.evaluate(() => window.swapCandidates('kbSwing', ['kbSwing']));
    if (swaps.includes('kbClean')) problems.push('kettlebell: the clean is offered as a swap for the swing');
    if (!swaps.includes('kbDeadlift')) problems.push('kettlebell: the deadlift is not offered as a swap for the swing');
    const wrongKit = await page.evaluate(ks => ks.filter(k => ['db', 'band'].includes(window.EX[k].eq || '')), swaps);
    if (wrongKit.length)
      problems.push('kettlebell: a dumbbell or band exercise is offered to a lifter who has a kettlebell');

    return { skipped: false, checks: up.length + flat.length + blocks.length + kbUp.length + kbOne.length + 23,
             problems, errors, up, flat, blocks, kbUp, kbOne };
  } finally {
    await browser.close();
    server.close();
  }
}
