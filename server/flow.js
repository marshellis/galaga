// What the published page does, played by two pretend players: a room with a code, the host starts, they see each other move, leave.
// Part of the tests, and played against the live server after every deploy: node flow.js wss://galaga-server.fly.dev/
const { Client } = require('colyseus.js');
const { live, sleep, assert } = require('./kit/try');

const until = async (what, ok, ms = 10000) => { for (const end = Date.now() + ms; !ok();) { if (Date.now() > end) throw new Error('never: ' + what); await sleep(20); } };
const quiet = (room) => { room.onMessage('*', () => {}); room.onLeave((code) => { room.leftWith = code; }); return room; };

async function flow(url) {
  const client = () => new Client(url.replace(/\/$/, ''));
  const a = quiet(await client().create('galaga', { displayName: 'Typed', mode: 'cooperative', subType: 'role_specialization' }));
  await until('the code', () => a.state.roomCode && a.state.players?.size === 1);
  const listed = (await client().getAvailableRooms('galaga')).find((r) => r.metadata?.roomCode === a.state.roomCode);
  const b = quiet(await client().joinById(listed.roomId, { displayName: 'Typed' }));
  await until('two in the room', () => a.state.players.size === 2 && b.state.players?.size === 2);
  for (const p of a.state.players.values()) assert.match(p.displayName, /^Guest-\d{4}$/);
  assert.deepEqual([b.state.hostId, b.state.subType], [a.sessionId, 'role_specialization']);
  b.send('set-role', { role: 'healer' }); a.send('set-shottype', { shotType: 'spread' });
  await until('roles', () => a.state.players.get(b.sessionId).role === 'healer' && b.state.players.get(a.sessionId).shotType === 'spread');
  b.send('start', {}); await sleep(200); assert.equal(a.state.phase, 'lobby', 'only the host starts');
  a.send('start', {}); await until('playing', () => b.state.phase === 'playing');
  const x = a.state.players.get(b.sessionId).x;
  b.send('input', { left: true, right: false, up: false, down: false, fire: true });
  await until('a sees b move', () => a.state.players.get(b.sessionId).x < x);
  await a.leave(); await until('b is host', () => b.state.hostId === b.sessionId && b.state.players.size === 1);
  await b.leave();
}

module.exports = { flow, until, quiet };
if (require.main === module) live(flow);
