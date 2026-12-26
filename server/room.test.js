// node --test room.test.js (after the build): the tests every room server has, then what is this one's own.
const { test } = require('node:test');
const { Client } = require('colyseus.js');
const { standardTests, start, sleep, assert } = require('./kit/try');
const { flow, until, quiet } = require('./flow');

const cmd = ['node', 'dist/index.js'];
const room = async (url, p, more) => { const r = quiet(await new Client(url.replace(/\/$/, '')).create('galaga', { displayName: 'Typed', pass: p, ...more })); await until('in', () => r.state.players?.get(r.sessionId)); return r; };

standardTests({
  room: 'galaga', guest: /^Guest-\d{4}$/, flow, cmd,
  enter: async (url, p) => {
    const r = await room(url, p), saw = []; for (const t of ['timeup', 'renewed']) r.onMessage(t, () => saw.push(t));
    return { name: r.state.players.get(r.sessionId).displayName, saw: (t) => until(t, () => saw.includes(t)), renew: (x) => r.send('renew', { pass: x }), closed: async () => { await until('closed', () => r.leftWith); return r.leftWith; }, leave: () => r.leave() };
  },
});

test('odd messages and floods stop nobody else\'s game', async () => {
  const s = await start({}, cmd);
  try {
    const a = await room(s.url, undefined, { mode: 5, subType: {} }), b = await room(s.url), c = await room(s.url);
    assert.deepEqual([a.state.gameMode, a.state.subType], ['cooperative', 'shared_lives']);
    a.send('start', {});
    for (const t of ['set-role', 'set-shottype', 'kick', 'input', 'renew', 'start']) for (const v of [undefined, null, 3, 'x', { role: 7, shotType: {}, sessionId: [] }, { role: 'king' }]) a.send(t, v);
    await sleep(500);
    assert.ok(!s.dead(), s.out); assert.equal(a.leftWith, undefined); assert.equal(a.state.phase, 'playing'); assert.equal(a.state.players.get(a.sessionId).role, 'shooter');
    for (let i = 0; i < 1500; i++) b.send('kick', {});
    await until('flood cut off', () => b.leftWith); assert.equal(b.leftWith, 4008);
    c.send('set-role', { role: 'x'.repeat(5000) }); await until('too big cut off', () => c.leftWith);
    assert.equal((await s.health()).players, 1); assert.ok(!s.dead(), s.out); await a.leave();
  } finally { s.stop(); }
});
