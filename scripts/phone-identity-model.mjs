// Offline policy model only. No network, Android imports, credentials, JWTs or SMS.
// Run with node scripts/phone-identity-model.mjs. Never register it as an auth provider.
const assert = (condition, description) => {
  if (!condition) throw Error(description);
  console.log('PASS', description);
};
const denied = 'Cannot complete verification';
const accepted = 'Check your phone if eligible';
function fixture() {
  let now = 0, sequence = 0;
  const bindings = new Map(), latest = new Map(), challenges = new Map(), budgets = new Map();
  const users = new Map([['A', {role:'patient'}], ['B', {role:'dentist'}]]);
  const sessions = [];
  // This double tracks only transaction IDs and verdicts, never real codes.
  const provider = {
    deliveries: [],
    send(id) { this.deliveries.push(id); },
    verify(id, proof) { return proof === id && this.deliveries.includes(id); }
  };
  function spend(key, max, interval) {
    const times = (budgets.get(key) || []).filter(t => now - t < interval);
    if (times.length >= max) return false;
    budgets.set(key, [...times, now]);
    return true;
  }
  function start(phone, purpose, actor, source='device') {
    const id = ++sequence;
    const reply = {id, message:accepted};
    if (!spend('source:'+source, 10, 3600) || !spend('cool:'+phone, 1, 60) ||
        !spend('send:'+phone, 3, 3600)) return reply;
    const key = purpose + ':' + phone;
    latest.set(key, id);
    const owner = bindings.get(phone);
    if (purpose === 'login' ? !owner : purpose !== 'bind' || owner || !users.has(actor)) return reply;
    challenges.set(id, {phone, purpose, actor, owner, source, key, until:now+300, attempts:0});
    provider.send(id);
    return reply;
  }
  function finish(id, proof, purpose, actor, source='device') {
    if (!spend('verify:'+source, 20, 900)) return denied;
    const c = challenges.get(id);
    if (!c || c.source !== source || c.purpose !== purpose || c.actor !== actor ||
        now >= c.until || latest.get(c.key) !== id || c.attempts >= 5 ||
        !spend('verify-phone:'+c.phone, 10, 900)) return denied;
    c.attempts++;
    if (!provider.verify(id, proof)) return denied;
    challenges.delete(id);
    const user = users.get(c.owner || actor);
    if (!user || user.disabled || bindings.get(c.phone) !== c.owner) return denied;
    if (purpose === 'bind') {
      if ([...bindings.values()].includes(actor)) return denied;
      bindings.set(c.phone, actor);
      return 'bound';
    }
    sessions.push({uid:c.owner, role:user.role});
    return 'issued';
  }
  return {start, finish, users, bindings, sessions, provider, advance:seconds=>{now+=seconds;}};
}
{
  const f = fixture();
  const unknown = f.start('unbound','login');
  const bind = f.start('phone','bind','A');
  assert(unknown.message === bind.message && f.finish(unknown.id,unknown.id,'login') === denied, 'unknown phone gets neutral response and no session');
  assert(f.finish(bind.id,bind.id,'bind','B') === denied && f.finish(bind.id,bind.id,'login') === denied, 'actor and purpose isolation');
  assert(f.finish(bind.id,bind.id,'bind','A') === 'bound' && !f.sessions.length, 'binding does not sign in');
  f.advance(60);
  const conflict = f.start('phone','bind','B');
  assert(f.finish(conflict.id,conflict.id,'bind','B') === denied && f.bindings.get('phone') === 'A', 'existing binding cannot be claimed');
  f.advance(60);
  const login = f.start('phone','login');
  assert(f.finish(login.id,login.id,'login',undefined,'other') === denied, 'wrong client denied');
  assert(f.finish(login.id,login.id,'login') === 'issued' && f.sessions[0].uid === 'A' && f.sessions[0].role === 'patient', 'server identity and role only');
  assert(f.finish(login.id,login.id,'login') === denied && f.sessions.length === 1, 'single consumption');
}
{
  const f = fixture();
  f.bindings.set('phone','B');
  const first = f.start('phone','login');
  f.start('phone','login');
  assert(f.provider.deliveries.length === 1, 'resend cooldown');
  f.advance(60);
  const second = f.start('phone','login');
  assert(f.finish(first.id,first.id,'login') === denied, 'resend invalidates earlier challenge');
  for (let i=0;i<5;i++) f.finish(second.id,null,'login');
  assert(f.finish(second.id,second.id,'login') === denied, 'attempt ceiling');
  f.advance(60);
  const third = f.start('phone','login');
  f.advance(300);
  assert(f.finish(third.id,third.id,'login') === denied, 'expiry boundary');
  f.start('phone','login',undefined,'other');
  assert(f.provider.deliveries.length === 3, 'hourly phone limit across clients');
}
for (const state of ['disabled','reassigned','provider outage']) {
  const f = fixture();
  f.bindings.set('phone','A');
  const {id} = f.start('phone','login');
  if (state === 'disabled') f.users.get('A').disabled = true;
  if (state === 'reassigned') f.bindings.set('phone','B');
  if (state === 'provider outage') f.provider.verify = () => false;
  assert(f.finish(id,id,'login') === denied && !f.sessions.length, state+' fails closed');
}
{
  const f = fixture();
  for(let i=0;i<11;i++) f.start('phone'+i,'bind','B');
  assert(f.provider.deliveries.length === 10, 'source send limit across numbers');
}
