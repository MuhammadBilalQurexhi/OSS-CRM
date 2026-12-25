(function () {
var SK = 'osCRM_me', OLD = 'osCRM_v1', ST = ['New', 'Contacted', 'Interested', 'Won', 'Lost'], TS = ['Pending', 'Progress', 'Done'],
  TL = { Pending: 'Pending', Progress: 'In progress', Done: 'Done' }, PTS = { New: 0, Contacted: 1, Interested: 2, Won: 5, Lost: 0 };
var $ = function (s) { return document.querySelector(s); };
var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
var uid = function () { return Math.random().toString(36).slice(2, 9); };
var ico = function (n) { return '<svg class="icon"><use href="#i-' + n + '"/></svg>'; };
var fd = function (t) { return t ? new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : ''; };
var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
var D = { users: [], teams: [], leads: [], tasks: [] }, ready = {}, db = null, session = '', view = '', scr = '', timedOut = false;
var pendingId = '', F = { q: '', st: '', ow: '' }, sel = new Set(), armed = '', MSG = {}, UP = null, pend = null;

/* ---------- data layer ---------- */
function getS() { try { return localStorage.getItem(SK) || ''; } catch (e) { return ''; } }
function setS(v) { try { localStorage.setItem(SK, v); } catch (e) {} }
function toast(t) { var el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { el.hidden = true; }, 6000); }
function put(c, o) { var r = {}; for (var k in o) if (k !== 'id') r[k] = o[k]; return db.doc(c + '/' + o.id).set(r); }
function upd(c, id, f) { return db.doc(c + '/' + id).update(f); }
function rem(c, id) { return db.doc(c + '/' + id).delete(); }
async function W(fn) { try { await fn(); return true; } catch (e) { toast('Could not save' + (e && e.code ? ' (' + e.code + ')' : '') + '. Check your connection. Team members also need Contributor access to this page.'); return false; } }
async function pool(items, fn, prog) {
  var i = 0, n = 0;
  async function w() { while (i < items.length) { var it = items[i++]; for (var a = 0; ; a++) { try { await fn(it); break; } catch (e) { if (a > 5 || !e || (e.code !== 'resource_exhausted' && e.code !== 'unavailable')) throw e; await sleep(500 * (a + 1)); } } n++; if (prog) prog(n); } }
  await Promise.all([w(), w(), w()]);
}
async function hashPw(pw, salt) {
  var enc = new TextEncoder(), k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  var b = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: 60000, hash: 'SHA-256' }, k, 256);
  return btoa(String.fromCharCode.apply(null, new Uint8Array(b)));
}
async function cred(pw) { var salt = uid() + uid(); return { salt: salt, hash: await hashPw(pw, salt) }; }
function U(id) { return D.users.filter(function (u) { return u.id === id; })[0]; }
function me() { return U(session); }
function uname(id) { var u = U(id); return u ? u.name : 'Unassigned'; }
function members() { var m = me(); return D.users.filter(function (u) { return u.role === 'member' && (m.role === 'super' || u.teamId === m.teamId); }); }
function scope() { var m = me(); if (m.role === 'super') return D.leads; var ids = m.role === 'admin' ? [m.id].concat(members().map(function (u) { return u.id; })) : [m.id]; return D.leads.filter(function (l) { return ids.indexOf(l.assignedTo) > -1; }); }
function assignees() { var m = me(); return m.role === 'super' ? D.users.filter(function (u) { return u.role !== 'super'; }) : [m].concat(members()); }
function teamName(id) { var t = D.teams.filter(function (t) { return t.id === id; })[0]; return t ? t.name : '-'; }
function stat(id) {
  var L = D.leads.filter(function (l) { return l.assignedTo === id; }), T = D.tasks.filter(function (t) { return t.assignedTo === id; });
  var o = { leads: L.length, contacted: L.filter(function (l) { return l.status !== 'New'; }).length, won: L.filter(function (l) { return l.status === 'Won'; }).length, td: T.filter(function (t) { return t.status === 'Done'; }).length, tt: T.length };
  o.score = L.reduce(function (s, l) { return s + (PTS[l.status] || 0); }, 0) + o.td * 2; return o;
}
function opts(list, val, ph) { return (ph ? '<option value="">' + ph + '</option>' : '') + list.map(function (u) { var v = u.id || u, t = u.name || u; return '<option value="' + esc(v) + '"' + (v === val ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join(''); }
function pill(s) { return '<span class="pill ' + s + '">' + (TL[s] || s) + '</span>'; }
function fld(id, lab, extra, type) { return '<div class="fld"><label for="' + id + '">' + lab + '</label><input id="' + id + '" type="' + (type || 'text') + '" ' + (extra || '') + '></div>'; }
function note(id) { var m = MSG[id]; return '<div id="' + id + '" role="status"' + (m ? ' class="msg ' + (m.ok ? 'ok' : 'err') + '">' + esc(m.t) : ' hidden>') + '</div>'; }
function say(id, t, ok) { MSG[id] = { t: t, ok: ok }; var e = $('#' + id); if (e) { e.hidden = false; e.className = 'msg ' + (ok ? 'ok' : 'err'); e.textContent = t; } }
function ini(n) { return n.split(/\s+/).slice(0, 2).map(function (w) { return w[0]; }).join('').toUpperCase(); }

/* ---------- charts ---------- */
function chart(rows) {
  if (!rows.length) return '<div class="empty">No team members yet.</div>';
  var lab = ['Leads', 'Won', 'Tasks done'], gw = 120, Wd = Math.max(560, rows.length * gw + 50), H = 250, pt = 16, pb = 42, pl = 34, ph = H - pt - pb, mx = Math.max(4, Math.max.apply(null, rows.map(function (r) { return Math.max(r.v[0], r.v[1], r.v[2]); })));
  var s = '<div class="leg" style="margin-bottom:8px">' + lab.map(function (l, i) { return '<span style="--c:var(--c' + ['2', '1', '3'][i] + ')">' + l + '</span>'; }).join('') + '</div><div class="cw"><svg class="ch" width="' + Wd + '" height="' + H + '" viewBox="0 0 ' + Wd + ' ' + H + '" role="img" aria-label="Performance by team member">';
  [0, .5, 1].forEach(function (f) { var y = pt + ph - ph * f; s += '<line class="g" x1="' + pl + '" x2="' + Wd + '" y1="' + y + '" y2="' + y + '"/><text x="' + (pl - 8) + '" y="' + (y + 4) + '" text-anchor="end">' + Math.round(mx * f) + '</text>'; });
  rows.forEach(function (r, i) {
    var x0 = pl + i * gw + (gw - 78) / 2;
    r.v.forEach(function (v, j) { var h = ph * v / mx; s += '<rect class="b' + j + '" x="' + (x0 + j * 26) + '" y="' + (pt + ph - h) + '" width="20" height="' + Math.max(h, 1) + '" rx="4"><title>' + esc(r.name) + ' - ' + lab[j] + ': ' + v + '</title></rect>'; });
    s += '<text x="' + (pl + i * gw + gw / 2) + '" y="' + (H - 16) + '" text-anchor="middle">' + esc(r.name.split(' ')[0]) + '</text>';
  });
  return s + '</svg></div>';
}
function statusBar(L) { var t = L.length || 1; return '<div class="stack">' + ST.map(function (s) { var c = L.filter(function (l) { return l.status === s; }).length; return '<i class="' + s + '" style="width:' + (c / t * 100) + '%" title="' + s + ': ' + c + '"></i>'; }).join('') + '</div><div class="leg">' + ST.map(function (s) { return '<span class="' + s + '" style="--c:var(--p)">' + s + ' <b>' + L.filter(function (l) { return l.status === s; }).length + '</b></span>'; }).join('') + '</div>'; }

/* ---------- views ---------- */
var V = {};
V.dash = function () {
  var m = me(), L = scope(), mem = members(), open = D.tasks.filter(function (t) { return t.status !== 'Done' && (m.role === 'super' || mem.some(function (x) { return x.id === t.assignedTo; }) || t.assignedTo === m.id); }).length;
  var h = '<div class="vh"><div><span class="eyebrow">' + (m.role === 'super' ? 'Company overview' : esc(teamName(m.teamId))) + '</span><h2>Dashboard</h2></div></div>';
  h += '<div class="stats">' + [['Total leads', L.length], ['Unassigned', L.filter(function (l) { return !l.assignedTo; }).length], ['Won', L.filter(function (l) { return l.status === 'Won'; }).length], ['Open tasks', open], [m.role === 'super' ? 'Employees' : 'Team members', m.role === 'super' ? D.users.length - 1 : mem.length]].map(function (s) { return '<div class="glass stat"><b>' + s[1] + '</b><span>' + s[0] + '</span></div>'; }).join('') + '</div>';
  return h + '<div class="grid2"><div class="glass card"><h3>Lead pipeline</h3>' + statusBar(L) + '</div><div class="glass card"><h3>Member performance</h3>' + chart(mem.map(function (u) { var s = stat(u.id); return { name: u.name, v: [s.leads, s.won, s.td] }; })) + '</div></div>';
};
V.leads = function () {
  var m = me(), ed = m.role !== 'member';
  var h = '<div class="vh"><div><span class="eyebrow">' + (m.role === 'super' ? 'All leads' : 'Team leads') + '</span><h2>Leads</h2></div>' + (ed ? '<button class="btn pri" data-act="addLead">' + ico('plus') + ' Add lead manually</button>' : '') + '</div>';
  if (ed) h += '<div class="bulk"><b>Assign selected</b><select id="bulkTo" aria-label="Assign to">' + opts(assignees(), '', 'Choose member') + '</select><button class="btn sm pri" data-act="assignSel">Assign</button><span class="muted">or</span><button class="btn sm" data-act="spread">Share unassigned evenly</button>' + note('bmsg') + '</div>';
  h += '<div class="tools"><input id="fq" placeholder="Search name, phone, company" aria-label="Search" value="' + esc(F.q) + '"><select id="fs" aria-label="Status">' + opts(ST, F.st, 'All statuses') + '</select>' + (ed ? '<select id="fo" aria-label="Owner"><option value="">All owners</option><option value="none"' + (F.ow === 'none' ? ' selected' : '') + '>Unassigned</option>' + opts(assignees(), F.ow) + '</select>' : '') + '</div><div class="tw" id="lt"></div>';
  return h;
};
function drawLeads() {
  var m = me(), ed = m.role !== 'member', L = scope().filter(function (l) { return (!F.st || l.status === F.st) && (!F.ow || (F.ow === 'none' ? !l.assignedTo : l.assignedTo === F.ow)) && (!F.q || (l.name + l.phone + l.company + l.email).toLowerCase().indexOf(F.q.toLowerCase()) > -1); });
  var el = $('#lt'); if (!el) return; if (!L.length) { el.innerHTML = '<div class="empty">No leads yet.</div>'; return; }
  L.sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
  el.innerHTML = '<table><thead><tr>' + (ed ? '<th><input type="checkbox" id="selAll" aria-label="Select all" style="width:auto"></th>' : '') + '<th>Lead</th><th>Phone</th><th>Company</th><th>Status</th><th>Owner</th><th>Last remark</th>' + (ed ? '<th></th>' : '') + '</tr></thead><tbody>' + L.map(function (l) {
    return '<tr>' + (ed ? '<td><input type="checkbox" style="width:auto" data-sel="' + l.id + '" aria-label="Select ' + esc(l.name) + '"' + (sel.has(l.id) ? ' checked' : '') + '></td>' : '') + '<td><b>' + esc(l.name) + '</b><br><small>' + esc(l.email) + '</small></td><td class="mono">' + esc(l.phone) + '</td><td>' + esc(l.company) + '<br><small>' + esc(l.segment) + '</small></td><td>' + pill(l.status) + '</td><td>' + (ed ? '<select data-chg="owner" data-id="' + l.id + '" aria-label="Owner">' + opts(assignees(), l.assignedTo, 'Unassigned') + '</select>' : esc(uname(l.assignedTo))) + '</td><td>' + (l.remark ? esc(l.remark) + '<br><small>' + esc(uname(l.remarkBy)) + ' · ' + fd(l.remarkAt) + '</small>' : '<small>No remark</small>') + '</td>' + (ed ? '<td><button class="btn sm" data-act="remark" data-id="' + l.id + '">Edit</button></td>' : '') + '</tr>';
  }).join('') + '</tbody></table>';
}
V.upload = function () { return '<div class="vh"><div><span class="eyebrow">Super admin</span><h2>Upload leads</h2></div></div><div class="grid2"><div class="glass card"><h3>1. Choose a file</h3><label class="drop" id="drop" for="upFile">' + ico('up').replace('class="icon"', 'class="icon" style="font-size:34px;color:var(--c1)"') + '<b>Drop a CSV or Excel file here</b><small>or click to browse (.csv, .xlsx, .xls)</small><input id="upFile" type="file" accept=".csv,.xlsx,.xls"></label><p class="muted" style="font-size:13px">First row must hold column names. Recognised: <span class="mono">name, phone, email, company, segment, source</span>. Rows with a phone number already in the CRM are skipped.</p></div><div class="glass card"><h3>2. Review and import</h3><div id="upPrev" class="muted">Nothing loaded yet.</div></div></div>'; };
function usersTable(list, showTeam) {
  if (!list.length) return '<div class="glass empty">No members yet.</div>';
  return '<div class="tw"><table><thead><tr><th>Name</th><th>Username</th><th>Role</th>' + (showTeam ? '<th>Team</th>' : '') + '<th>Segment</th><th>Leads</th><th></th></tr></thead><tbody>' + list.map(function (u) { return '<tr><td><b>' + esc(u.name) + '</b></td><td class="mono">' + esc(u.username) + '</td><td>' + (u.role === 'admin' ? 'Team admin' : 'Team member') + '</td>' + (showTeam ? '<td>' + esc(teamName(u.teamId)) + '</td>' : '') + '<td>' + esc(u.segment || '-') + '</td><td>' + stat(u.id).leads + '</td><td style="white-space:nowrap"><button class="btn sm" data-act="editUser" data-id="' + u.id + '">Edit</button> <button class="btn sm bad" data-act="delUser" data-id="' + u.id + '">' + (armed === u.id ? 'Sure?' : 'Remove') + '</button></td></tr>'; }).join('') + '</tbody></table></div>';
}
V.staff = function () {
  return '<div class="vh"><div><span class="eyebrow">Super admin</span><h2>Employees</h2></div></div><div class="grid2"><div class="glass card"><h3>Create employee</h3><form class="form" data-form="staff" autocomplete="off"><div class="row2">' + fld('sName', 'Full name', 'required') + fld('sUser', 'Username', 'required autocapitalize="off"') + '</div><div class="row2">' + fld('sPass', 'Password', 'required minlength="6"', 'password') + '<div class="fld"><label for="sRole">Role</label><select id="sRole"><option value="member">Team member</option><option value="admin">Team admin (leader)</option></select></div></div><div class="row2" id="sMemRow"><div class="fld"><label for="sTeam">Team</label><select id="sTeam">' + opts(D.teams, '', 'Choose team') + '</select></div>' + fld('sSeg', 'Segment', 'placeholder="e.g. Real Estate"') + '</div><div id="sAdmRow" hidden>' + fld('sTeamName', 'Team name', 'placeholder="e.g. Sales Karachi"') + '</div><button class="btn pri" type="submit">' + ico('plus') + ' Create</button>' + note('smsg') + '</form></div><div class="glass card"><h3>Teams</h3>' + (D.teams.length ? D.teams.map(function (t) { var c = D.users.filter(function (u) { return u.teamId === t.id && u.role === 'member'; }).length; return '<p style="margin:0 0 10px"><b>' + esc(t.name) + '</b><br><small>Leader: ' + esc(uname(t.leaderId)) + ' · ' + c + ' member' + (c === 1 ? '' : 's') + '</small></p>'; }).join('') : '<div class="empty">No teams yet. Create a team admin first.</div>') + '</div></div><h3 style="margin:22px 0 12px">All employees</h3>' + usersTable(D.users.filter(function (u) { return u.role !== 'super'; }), true);
};
V.team = function () { var m = me(); return '<div class="vh"><div><span class="eyebrow">' + esc(teamName(m.teamId)) + '</span><h2>My team</h2></div></div><div class="glass card" style="margin-bottom:18px"><h3>Add team member</h3><form class="form" data-form="member" autocomplete="off"><div class="row2">' + fld('mName', 'Full name', 'required') + fld('mUser', 'Username', 'required autocapitalize="off"') + fld('mPass', 'Password', 'required minlength="6"', 'password') + fld('mSeg', 'Segment', 'placeholder="e.g. Retail"') + '</div><div><button class="btn pri" type="submit">' + ico('plus') + ' Add member</button></div>' + note('mmsg') + '</form></div>' + usersTable(members(), false); };
function taskTable(ed) {
  var m = me(), ids = assignees().map(function (u) { return u.id; }), T = D.tasks.filter(function (t) { return ed ? ids.indexOf(t.assignedTo) > -1 : t.assignedTo === m.id; }).sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
  var today = new Date().toISOString().slice(0, 10);
  return T.length ? '<div class="tw"><table><thead><tr><th>Task</th>' + (ed ? '<th>Assigned to</th>' : '<th>From</th>') + '<th>Due</th><th>Status</th>' + (ed ? '<th></th>' : '') + '</tr></thead><tbody>' + T.map(function (t) { var late = t.status !== 'Done' && t.due && t.due < today; return '<tr><td><b>' + esc(t.title) + '</b><br><small>' + esc(t.detail) + '</small></td><td>' + esc(uname(ed ? t.assignedTo : t.assignedBy)) + '</td><td>' + (t.due ? fd(t.due) + (late ? ' <small style="color:var(--bad)">overdue</small>' : '') : '-') + '</td><td><select data-chg="task" data-id="' + t.id + '" aria-label="Status">' + TS.map(function (s) { return '<option value="' + s + '"' + (s === t.status ? ' selected' : '') + '>' + TL[s] + '</option>'; }).join('') + '</select></td>' + (ed ? '<td><button class="btn sm bad" data-act="delTask" data-id="' + t.id + '">' + (armed === t.id ? 'Sure?' : 'Delete') + '</button></td>' : '') + '</tr>'; }).join('') + '</tbody></table></div>' : '<div class="glass empty">No tasks yet.</div>';
}
V.tasks = function () {
  var m = me(), ed = m.role !== 'member', h = '<div class="vh"><div><span class="eyebrow">' + (ed ? 'Assign and track' : 'Your tasks') + '</span><h2>Tasks</h2></div></div>';
  if (ed) h += '<div class="glass card" style="margin-bottom:18px"><h3>New task</h3><form class="form" data-form="task"><div class="row2">' + fld('tTitle', 'Title', 'required') + '<div class="fld"><label for="tTo">Assign to</label><select id="tTo" required>' + opts(assignees().filter(function (u) { return u.id !== m.id; }), '', 'Choose member') + '</select></div>' + fld('tDue', 'Due date', '', 'date') + '</div><div class="fld"><label for="tDet">Details</label><textarea id="tDet"></textarea></div><div><button class="btn pri" type="submit">' + ico('plus') + ' Assign task</button></div>' + note('tmsg') + '</form></div>';
  return h + taskTable(ed);
};
V.perf = function () {
  var rows = members().map(function (u) { return { u: u, s: stat(u.id) }; }).sort(function (a, b) { return b.s.score - a.s.score; }), mx = Math.max(1, rows.length ? rows[0].s.score : 1);
  return '<div class="vh"><div><span class="eyebrow">Ranked by score</span><h2>Performance</h2></div></div><div class="glass card" style="margin-bottom:18px"><h3>Leads, wins and tasks</h3>' + chart(rows.map(function (r) { return { name: r.u.name, v: [r.s.leads, r.s.won, r.s.td] }; })) + '</div>' + (rows.length ? '<div class="tw"><table><thead><tr><th>#</th><th>Member</th><th>Team</th><th>Leads</th><th>Contacted</th><th>Won</th><th>Tasks</th><th>Score</th></tr></thead><tbody>' + rows.map(function (r, i) { return '<tr><td class="mono">' + (i + 1) + '</td><td><b>' + esc(r.u.name) + '</b></td><td>' + esc(teamName(r.u.teamId)) + '</td><td>' + r.s.leads + '</td><td>' + r.s.contacted + '</td><td>' + r.s.won + '</td><td>' + r.s.td + '/' + r.s.tt + '</td><td><b>' + r.s.score + '</b><div class="bar"><i style="width:' + (r.s.score / mx * 100) + '%"></i></div></td></tr>'; }).join('') + '</tbody></table></div><p class="muted" style="font-size:13px">Score = points per lead by current stage (Contacted 1, Interested 2, Won 5) + 2 per completed task.</p>' : '');
};
V.mine = function () {
  var m = me(), s = stat(m.id);
  return '<div class="vh"><div><span class="eyebrow">' + esc(teamName(m.teamId)) + (m.segment ? ' · ' + esc(m.segment) : '') + '</span><h2>My work</h2></div></div><div class="stats">' + [['My leads', s.leads], ['Won', s.won], ['Tasks done', s.td + '/' + s.tt], ['Score', s.score]].map(function (x) { return '<div class="glass stat"><b>' + x[1] + '</b><span>' + x[0] + '</span></div>'; }).join('') + '</div><h3 style="margin:6px 0 12px">Tasks assigned to me</h3>' + taskTable(false) + '<h3 style="margin:22px 0 12px">Leads assigned to me</h3><div class="tw" id="lt"></div>';
};
V.gen = function () {
  var m = me(), mine = D.leads.filter(function (l) { return l.createdBy === m.id; }).length;
  return '<div class="vh"><div><span class="eyebrow">' + esc(m.segment || 'Your segment') + '</span><h2>Generate lead</h2></div></div><div class="glass card" style="max-width:640px"><form class="form" data-form="gen"><div class="row2">' + fld('gName', 'Lead name', 'required') + fld('gPhone', 'Phone', 'required', 'tel') + fld('gEmail', 'Email', '', 'email') + fld('gCo', 'Company') + fld('gSeg', 'Segment', 'value="' + esc(m.segment || '') + '"') + fld('gSrc', 'Source', 'value="Self generated"') + '</div><div><button class="btn pri" type="submit">' + ico('plus') + ' Save lead</button></div>' + note('gmsg') + '</form></div><p class="muted">You have generated ' + mine + ' lead' + (mine === 1 ? '' : 's') + ' so far. They appear under My work.</p>';
};
var NAV = { super: [['dash', 'grid', 'Dashboard'], ['leads', 'list', 'Leads'], ['upload', 'up', 'Upload leads'], ['staff', 'users', 'Employees'], ['tasks', 'task', 'Tasks'], ['perf', 'chart', 'Performance']], admin: [['dash', 'grid', 'Dashboard'], ['team', 'users', 'My team'], ['leads', 'list', 'Team leads'], ['tasks', 'task', 'Tasks'], ['perf', 'chart', 'Performance']], member: [['mine', 'grid', 'My work'], ['gen', 'plus', 'Generate lead']] };
var ROLE = { super: 'Super admin', admin: 'Team admin', member: 'Team member' };

/* ---------- screens ---------- */
function center(h) { $('#app').innerHTML = '<div class="center"><div class="glass lcard" style="text-align:center">' + h + '</div></div>'; }
function shell() {
  var m = me(), nav = NAV[m.role]; if (!nav.some(function (n) { return n[0] === view; })) view = nav[0][0];
  $('#app').innerHTML = '<div class="app"><aside class="side"><div class="brand"><span class="mark"></span>Optimize Sphere CRM</div><div class="who"><span class="av">' + esc(ini(m.name)) + '</span><div style="min-width:0"><b>' + esc(m.name) + '</b><small>' + ROLE[m.role] + '</small></div></div><nav class="nav" aria-label="Sections">' + nav.map(function (n) { return '<button data-act="nav" data-v="' + n[0] + '"' + (n[0] === view ? ' class="on"' : '') + '>' + ico(n[1]) + n[2] + '</button>'; }).join('') + '</nav><div class="sp"></div><div class="sbtm"><button class="btn sm" data-act="theme" aria-label="Switch theme">' + ico('sun') + '</button><button class="btn sm" data-act="logout">' + ico('out') + ' Log out</button></div></aside><main id="view"></main></div>';
  refresh();
}
function keep(fn) {
  var v = $('#view'), vals = {}, ae = document.activeElement, aid = ae && ae.id && v.contains(ae) ? ae.id : '', ss, se;
  v.querySelectorAll('input[id],select[id],textarea[id]').forEach(function (e) { if (e.type !== 'file' && e.id !== 'selAll') vals[e.id] = e.type === 'checkbox' ? e.checked : e.value; });
  if (aid && ae.selectionStart != null) { ss = ae.selectionStart; se = ae.selectionEnd; }
  var top = window.scrollY; fn();
  Object.keys(vals).forEach(function (i) { var e = document.getElementById(i); if (e && e.type !== 'file') { if (e.type === 'checkbox') e.checked = vals[i]; else if (e.value !== vals[i]) e.value = vals[i]; } });
  if (aid) { var n = document.getElementById(aid); if (n) { n.focus(); try { if (ss != null) n.setSelectionRange(ss, se); } catch (x) {} } }
  window.scrollTo(0, top);
}
function refresh() {
  var m = me(); if (!m || !$('#view')) return;
  document.querySelectorAll('.nav button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === view); });
  keep(function () { $('#view').innerHTML = V[view](); if ($('#lt')) drawLeads(); });
}
function go(v) { view = v; MSG = {}; sel.clear(); armed = ''; refresh(); window.scrollTo(0, 0); }
function loginView() {
  $('#app').innerHTML = '<div class="login"><div class="glass lcard"><div class="brand"><span class="mark"></span>Optimize Sphere CRM</div><div><h1>Sign in</h1><p class="muted" style="margin:8px 0 0">Use the username and password your admin gave you.</p></div><form class="form" data-form="login">' + fld('lUser', 'Username', 'required autocomplete="username" autocapitalize="off"') + fld('lPass', 'Password', 'required autocomplete="current-password"', 'password') + '<button class="btn pri" type="submit">Sign in</button>' + note('lmsg') + '</form><small>Forgot your password? Ask your super admin to reset it.</small></div></div>';
}
function oldData() {
  try {
    var o = JSON.parse(localStorage.getItem(OLD)); if (!o || !o.users) return null;
    var us = o.users.filter(function (u) { return !/^u[1-5]$/.test(u.id); }), ls = (o.leads || []).filter(function (l) { return l.source !== 'Sample list'; }), ts = (o.tasks || []).filter(function (t) { return !/^k[0-4]$/.test(t.id); });
    return us.length || ls.length || ts.length ? { o: o, us: us, ls: ls, ts: ts } : null;
  } catch (e) { return null; }
}
function setupView() {
  var od = oldData();
  $('#app').innerHTML = '<div class="login"><div class="glass lcard"><div class="brand"><span class="mark"></span>Optimize Sphere CRM</div><div><h1>Create the super admin</h1><p class="muted" style="margin:8px 0 0">First-time setup. This account can create every other login.</p></div><form class="form" data-form="setup" autocomplete="off">' + fld('uName', 'Your name', 'required') + fld('uUser', 'Username', 'required autocapitalize="off"') + fld('uPass', 'Password (6+ characters)', 'required minlength="6"', 'password') + (od ? '<label style="display:flex;gap:10px;align-items:flex-start;font-size:14px"><input id="uOld" type="checkbox" checked style="width:auto;margin-top:4px"><span>Bring over ' + od.us.length + ' employees, ' + od.ls.length + ' leads and ' + od.ts.length + ' tasks from the earlier version on this browser</span></label>' : '') + '<button class="btn pri" type="submit">Create and continue</button>' + note('umsg') + '</form></div></div>';
}
function usable() { return ready.users || (timedOut && D.users.length > 0); }
function onData() {
  if (!usable()) return;
  if (pendingId && session === pendingId && !me()) return;
  var m = me(); if (session && !m) { session = ''; setS(''); }
  var want = m ? 'app' : (D.users.length ? 'login' : 'setup');
  if (want !== scr) { scr = want; if (want === 'app') shell(); else if (want === 'login') loginView(); else setupView(); return; }
  if (scr === 'app') { var nav = NAV[m.role]; if (!nav.some(function (n) { return n[0] === view; })) view = nav[0][0]; refresh(); }
}
async function boot() {
  center('<div class="spin"></div><b>Connecting to your CRM…</b>');
  try { db = window.claude && claude.use ? await claude.use('db') : null; } catch (e) { db = null; }
  if (!db) { center('<h3 style="margin-bottom:10px">Can\'t open the shared database</h3><p class="muted">Open this CRM from its link while signed in to claude.ai. Ask the owner to share it with you if it does not open.</p>'); return; }
  session = getS();
  ['users', 'teams', 'leads', 'tasks'].forEach(function (c) {
    db.collection(c).onSnapshot(function (s) { D[c] = s.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }); if (!s.metadata.fromCache) ready[c] = true; onData(); }, function (e) { center('<h3 style="margin-bottom:10px">Connection lost</h3><p class="muted">Reload the page to reconnect.</p>'); });
  });
  setTimeout(function () { if (!ready.users) { timedOut = true; if (!usable()) center('<div class="spin"></div><b>Still connecting…</b><p class="muted">The database is slow to answer. This page keeps trying.</p>'); else onData(); } }, 10000);
}

/* ---------- upload ---------- */
var MAP = { name: ['name', 'fullname', 'leadname', 'customer', 'customername', 'contactname'], phone: ['phone', 'mobile', 'contact', 'number', 'cell', 'phoneno', 'mobileno', 'whatsapp', 'phonenumber'], email: ['email', 'mail', 'emailaddress'], company: ['company', 'business', 'organization', 'organisation', 'org', 'companyname'], segment: ['segment', 'category', 'industry'], source: ['source'] };
function nk(k) { return String(k).toLowerCase().replace(/[^a-z0-9]/g, ''); }
function norm(rows) { return rows.map(function (r) { var o = {}; Object.keys(r).forEach(function (k) { var n = nk(k); Object.keys(MAP).forEach(function (f) { if (MAP[f].indexOf(n) > -1 && !o[f]) o[f] = String(r[k]).trim(); }); }); return o; }).filter(function (o) { return o.name || o.phone; }); }
function csv(t) { var rows = [], r = [], c = '', q = false; for (var i = 0; i < t.length; i++) { var ch = t[i]; if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; } else if (ch === '"') q = true; else if (ch === ',') { r.push(c); c = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; r.push(c); c = ''; if (r.some(Boolean)) rows.push(r); r = []; } else c += ch; } r.push(c); if (r.some(Boolean)) rows.push(r); if (!rows.length) return []; var h = rows[0]; return rows.slice(1).map(function (x) { var o = {}; h.forEach(function (k, i) { o[k] = x[i] || ''; }); return o; }); }
function readFile(f) {
  if (!f) return; var rd = new FileReader(), x = /\.xlsx?$/i.test(f.name);
  rd.onload = function () { try { var rows; if (x) { if (!window.XLSX) throw new Error('The Excel reader did not load. Save the sheet as CSV and try again.'); var wb = XLSX.read(rd.result, { type: 'array' }); rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' }); } else rows = csv(String(rd.result).replace(/^\uFEFF/, '')); UP = { name: f.name, rows: norm(rows) }; prev(); } catch (e) { $('#upPrev').innerHTML = '<div class="msg err">' + esc(e.message || 'Could not read this file.') + '</div>'; } };
  x ? rd.readAsArrayBuffer(f) : rd.readAsText(f);
}
function prev() {
  var R = UP.rows; if (!R.length) { $('#upPrev').innerHTML = '<div class="msg err">No usable rows in ' + esc(UP.name) + '. Check that the first row has column names such as name and phone.</div>'; return; }
  $('#upPrev').innerHTML = '<p style="margin:0 0 10px"><b>' + R.length + '</b> leads found in <span class="mono">' + esc(UP.name) + '</span></p><div class="tw" style="margin-bottom:12px"><table style="min-width:420px"><thead><tr><th>Name</th><th>Phone</th><th>Company</th></tr></thead><tbody>' + R.slice(0, 5).map(function (r) { return '<tr><td>' + esc(r.name) + '</td><td class="mono">' + esc(r.phone) + '</td><td>' + esc(r.company) + '</td></tr>'; }).join('') + '</tbody></table></div><div class="fld" style="margin-bottom:12px"><label for="upTo">Assign on import</label><select id="upTo"><option value="">Keep unassigned</option><option value="__even">Share evenly among all team members</option>' + opts(assignees(), '') + '</select></div><button class="btn pri" id="impBtn" data-act="import">Import leads</button><div id="upmsg" class="msg" style="margin-top:12px" hidden></div>';
}
async function doImport() {
  var R = UP.rows, to = $('#upTo').value, have = {}, skip = 0, pl = D.users.filter(function (u) { return u.role === 'member'; }), k = 0, items = [];
  D.leads.forEach(function (l) { have[String(l.phone).replace(/\D/g, '')] = 1; });
  R.forEach(function (r) { var p = String(r.phone || '').replace(/\D/g, ''); if (p && have[p]) { skip++; return; } if (p) have[p] = 1; var ow = to === '__even' ? (pl.length ? pl[k++ % pl.length].id : '') : to; items.push({ id: uid(), name: r.name || '(no name)', phone: r.phone || '', email: r.email || '', company: r.company || '', segment: r.segment || '', source: r.source || UP.name, status: 'New', assignedTo: ow, createdBy: me().id, remark: '', remarkBy: '', remarkAt: 0, createdAt: Date.now() }); });
  var b = $('#impBtn'), msg = $('#upmsg'); b.disabled = true; msg.hidden = false; msg.className = 'msg';
  var ok = await W(function () { return pool(items, function (o) { return put('leads', o); }, function (n) { msg.textContent = 'Saving ' + n + ' of ' + items.length + '…'; }); });
  msg.className = 'msg ' + (ok ? 'ok' : 'err'); msg.textContent = ok ? items.length + ' leads imported' + (skip ? ', ' + skip + ' skipped (phone already in CRM).' : '.') : 'Import stopped part-way. Re-upload the same file: leads already saved are skipped.'; if (ok) UP = null; else b.disabled = false;
}

/* ---------- modals ---------- */
function modal(h) { var m = $('#modal'); m.hidden = false; m.innerHTML = '<div class="modal" data-act="closeBg"><div class="glass" role="dialog">' + h + '</div></div>'; var f = m.querySelector('input,select,textarea'); if (f) f.focus(); }
function closeModal() { $('#modal').hidden = true; $('#modal').innerHTML = ''; }
function leadForm(l) {
  var m = me(), x = l || {}; return fld('aName', 'Name', 'required value="' + esc(x.name) + '"') + '<div class="row2">' + fld('aPhone', 'Phone', 'required value="' + esc(x.phone) + '"', 'tel') + fld('aEmail', 'Email', 'value="' + esc(x.email) + '"', 'email') + fld('aCo', 'Company', 'value="' + esc(x.company) + '"') + fld('aSeg', 'Segment', 'value="' + esc(x.segment) + '"') + '</div>';
}
function userForm(u) {
  var m = me(); return '<div class="row2">' + fld('eName', 'Full name', 'required value="' + esc(u.name) + '"') + fld('eUser', 'Username', 'required autocapitalize="off" value="' + esc(u.username) + '"') + fld('ePass', 'New password', 'minlength="6" placeholder="Leave blank to keep" autocomplete="new-password"', 'password') + (u.role === 'member' ? fld('eSeg', 'Segment', 'value="' + esc(u.segment) + '"') : '') + '</div>' + (u.role === 'admin' ? fld('eTeam', 'Team name', 'value="' + esc(teamName(u.teamId)) + '"') : (m.role === 'super' ? '<div class="fld"><label for="eTeamSel">Team</label><select id="eTeamSel">' + opts(D.teams, u.teamId) + '</select></div>' : ''));
}

/* ---------- actions ---------- */
var A = {
  nav: function (b) { F = { q: '', st: '', ow: '' }; go(b.dataset.v); },
  theme: function () { var r = document.documentElement, c = r.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'); r.dataset.theme = c === 'dark' ? 'light' : 'dark'; },
  logout: function () { session = ''; setS(''); scr = 'login'; loginView(); },
  assignSel: async function () { var to = $('#bulkTo').value; if (!to) return say('bmsg', 'Choose who to assign to.'); if (!sel.size) return say('bmsg', 'Select at least one lead.'); var ids = Array.from(sel); sel.clear(); await W(function () { return pool(ids, function (id) { return upd('leads', id, { assignedTo: to }); }); }); },
  spread: async function () { var p = members(), k = 0, L = scope().filter(function (l) { return !l.assignedTo; }); if (!p.length) return say('bmsg', 'No team members to share with.'); if (!L.length) return say('bmsg', 'No unassigned leads.'); await W(function () { return pool(L, function (l) { return upd('leads', l.id, { assignedTo: p[k++ % p.length].id }); }); }); },
  addLead: function () { modal('<h3 style="margin-bottom:14px">Add lead</h3><form class="form" data-form="addlead">' + leadForm() + '<div class="row2">' + fld('aSrc', 'Source', 'value="Manual entry"') + '<div class="fld"><label for="aTo">Assign to</label><select id="aTo">' + opts(assignees(), '', 'Unassigned') + '</select></div></div>' + note('almsg') + '<div style="display:flex;gap:10px"><button class="btn pri" type="submit">Save lead</button><button class="btn" type="button" data-act="closeModal">Cancel</button></div></form>'); },
  remark: function (b) { var l = D.leads.filter(function (x) { return x.id === b.dataset.id; })[0]; if (!l) return; modal('<h3 style="margin-bottom:14px">Update lead</h3><form class="form" data-form="remark" data-id="' + l.id + '">' + leadForm(l) + '<div class="fld"><label for="rSt">Status</label><select id="rSt">' + opts(ST, l.status) + '</select></div><div class="fld"><label for="rTx">Last remark</label><textarea id="rTx" placeholder="What happened on the last contact?">' + esc(l.remark) + '</textarea></div><div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn pri" type="submit">Save</button><button class="btn" type="button" data-act="closeModal">Cancel</button><button class="btn bad" type="button" data-act="delLead" data-id="' + l.id + '" style="margin-left:auto">Delete lead</button></div></form>'); },
  delLead: async function (b) { if (armed !== b.dataset.id) { armed = b.dataset.id; b.textContent = 'Sure? Click again'; return; } armed = ''; if (await W(function () { return rem('leads', b.dataset.id); })) closeModal(); },
  editUser: function (b) { var u = U(b.dataset.id); if (u) modal('<h3 style="margin-bottom:14px">Edit ' + esc(u.name) + '</h3><form class="form" data-form="euser" data-id="' + u.id + '" autocomplete="off">' + userForm(u) + note('emsg') + '<div style="display:flex;gap:10px"><button class="btn pri" type="submit">Save</button><button class="btn" type="button" data-act="closeModal">Cancel</button></div></form>'); },
  closeModal: closeModal, closeBg: function (b, e) { if (e.target === b) closeModal(); },
  delUser: async function (b) {
    var id = b.dataset.id, u = U(id); if (armed !== id) { armed = id; return refresh(); } armed = '';
    if (u.role === 'admin' && D.users.some(function (x) { return x.teamId === u.teamId && x.role === 'member'; })) { toast('Remove this team admin\'s members first, or move them to another team.'); return refresh(); }
    var ops = []; D.leads.forEach(function (l) { if (l.assignedTo === id) ops.push(function () { return upd('leads', l.id, { assignedTo: '' }); }); }); D.tasks.forEach(function (t) { if (t.assignedTo === id) ops.push(function () { return rem('tasks', t.id); }); });
    if (u.role === 'admin') ops.push(function () { return rem('teams', u.teamId); }); ops.push(function () { return rem('users', id); });
    await W(function () { return pool(ops, function (f) { return f(); }); });
  },
  delTask: async function (b) { var id = b.dataset.id; if (armed !== id) { armed = id; return refresh(); } armed = ''; await W(function () { return rem('tasks', id); }); },
  import: doImport
};
function userTaken(un, except) { un = un.trim().toLowerCase(); return D.users.some(function (u) { return u.id !== except && u.username.toLowerCase() === un; }); }
var FORMS = {
  login: async function () {
    var un = $('#lUser').value.trim().toLowerCase(), u = D.users.filter(function (a) { return a.username.toLowerCase() === un; })[0], ok = false;
    if (u && u.hash) ok = (await hashPw($('#lPass').value, u.salt)) === u.hash;
    if (!ok) return say('lmsg', 'Wrong username or password.');
    session = u.id; setS(u.id); view = ''; scr = 'app'; shell();
  },
  setup: async function () {
    if (D.users.length) return say('umsg', 'An account already exists. Reload the page to sign in.');
    var id = uid(), c = await cred($('#uPass').value); pendingId = id; session = id; setS(id); var imp = $('#uOld') && $('#uOld').checked, od = imp ? oldData() : null;
    var ok = await W(async function () {
      await put('users', { id: id, name: $('#uName').value.trim(), username: $('#uUser').value.trim().toLowerCase(), role: 'super', teamId: '', segment: '', salt: c.salt, hash: c.hash, createdAt: Date.now() });
      if (!od) return;
      var rm = function (x) { return /^u[1-5]$/.test(x) ? (x === 'u1' ? id : '') : x; }, items = [];
      od.o.teams.filter(function (t) { return t.id !== 't1'; }).forEach(function (t) { items.push(['teams', { id: t.id, name: t.name, leaderId: rm(t.leaderId) }]); });
      for (var i = 0; i < od.us.length; i++) { var u = od.us[i], cc = await cred(u.password || uid()); items.push(['users', { id: u.id, name: u.name, username: u.username, role: u.role, teamId: u.teamId || '', segment: u.segment || '', salt: cc.salt, hash: cc.hash, createdAt: Date.now() }]); }
      od.ls.forEach(function (l) { items.push(['leads', { id: l.id, name: l.name, phone: l.phone || '', email: l.email || '', company: l.company || '', segment: l.segment || '', source: l.source || '', status: l.status, assignedTo: rm(l.assignedTo), createdBy: rm(l.createdBy), remark: l.remark || '', remarkBy: rm(l.remarkBy), remarkAt: l.remarkAt || 0, createdAt: l.createdAt || Date.now() }]); });
      od.ts.forEach(function (t) { items.push(['tasks', { id: t.id, title: t.title, detail: t.detail || '', assignedTo: rm(t.assignedTo), assignedBy: rm(t.assignedBy), due: t.due || '', status: t.status, createdAt: t.createdAt || Date.now() }]); });
      await pool(items, function (x) { return put(x[0], x[1]); });
    });
    pendingId = '';
    if (!ok) { session = ''; setS(''); return; } if (od) try { localStorage.removeItem(OLD); } catch (e) {}
    onData();
  },
  staff: async function (f) {
    var role = $('#sRole').value, team = $('#sTeam').value, name = $('#sName').value.trim(), un = $('#sUser').value.trim().toLowerCase();
    if (userTaken(un)) return say('smsg', 'That username is taken.'); if (role === 'member' && !team) return say('smsg', 'Choose a team for this member, or create a team admin first.');
    var c = await cred($('#sPass').value), id = uid(), tid = role === 'admin' ? uid() : team, tn = $('#sTeamName') ? $('#sTeamName').value.trim() : '';
    if (await W(async function () { if (role === 'admin') await put('teams', { id: tid, name: tn || name.split(' ')[0] + "'s team", leaderId: id }); await put('users', { id: id, name: name, username: un, role: role, teamId: tid, segment: role === 'member' ? $('#sSeg').value.trim() : '', salt: c.salt, hash: c.hash, createdAt: Date.now() }); })) { f.reset(); $('#sMemRow').hidden = false; $('#sAdmRow').hidden = true; say('smsg', name + ' was created. Share the username and password with them.', true); }
  },
  member: async function (f) {
    var name = $('#mName').value.trim(), un = $('#mUser').value.trim().toLowerCase(); if (userTaken(un)) return say('mmsg', 'That username is taken.');
    var c = await cred($('#mPass').value);
    if (await W(function () { return put('users', { id: uid(), name: name, username: un, role: 'member', teamId: me().teamId, segment: $('#mSeg').value.trim(), salt: c.salt, hash: c.hash, createdAt: Date.now() }); })) { f.reset(); say('mmsg', name + ' was added to your team.', true); }
  },
  euser: async function (f) {
    var id = f.dataset.id, u = U(id), m = me(), un = $('#eUser').value.trim().toLowerCase();
    if (!u || (m.role === 'admin' && (u.teamId !== m.teamId || u.role !== 'member'))) return say('emsg', 'You cannot edit this person.'); if (userTaken(un, id)) return say('emsg', 'That username is taken.');
    var d = { name: $('#eName').value.trim(), username: un }; if ($('#eSeg')) d.segment = $('#eSeg').value.trim(); if ($('#eTeamSel') && $('#eTeamSel').value) d.teamId = $('#eTeamSel').value;
    if ($('#ePass').value) { var c = await cred($('#ePass').value); d.salt = c.salt; d.hash = c.hash; }
    if (await W(async function () { await upd('users', id, d); if (u.role === 'admin' && $('#eTeam') && $('#eTeam').value.trim()) await upd('teams', u.teamId, { name: $('#eTeam').value.trim() }); })) closeModal();
  },
  task: async function (f) { var to = $('#tTo').value; if (!to) return say('tmsg', 'Choose who gets the task.'); if (await W(function () { return put('tasks', { id: uid(), title: $('#tTitle').value.trim(), detail: $('#tDet').value.trim(), assignedTo: to, assignedBy: me().id, due: $('#tDue').value, status: 'Pending', createdAt: Date.now() }); })) { f.reset(); say('tmsg', 'Task assigned.', true); } },
  gen: async function (f) {
    var p = $('#gPhone').value.replace(/\D/g, ''); if (D.leads.some(function (l) { return String(l.phone).replace(/\D/g, '') === p; })) return say('gmsg', 'A lead with this phone number already exists.'); var m = me();
    if (await W(function () { return put('leads', { id: uid(), name: $('#gName').value.trim(), phone: $('#gPhone').value.trim(), email: $('#gEmail').value.trim(), company: $('#gCo').value.trim(), segment: $('#gSeg').value.trim(), source: $('#gSrc').value.trim(), status: 'New', assignedTo: m.id, createdBy: m.id, remark: '', remarkBy: '', remarkAt: 0, createdAt: Date.now() }); })) { f.reset(); $('#gSeg').value = m.segment || ''; $('#gSrc').value = 'Self generated'; say('gmsg', 'Lead saved. It now shows in My work.', true); }
  },
  addlead: async function () {
    var p = $('#aPhone').value.replace(/\D/g, ''); if (p && D.leads.some(function (l) { return String(l.phone).replace(/\D/g, '') === p; })) return say('almsg', 'A lead with this phone number already exists.');
    if (await W(function () { return put('leads', { id: uid(), name: $('#aName').value.trim(), phone: $('#aPhone').value.trim(), email: $('#aEmail').value.trim(), company: $('#aCo').value.trim(), segment: $('#aSeg').value.trim(), source: $('#aSrc').value.trim(), status: 'New', assignedTo: $('#aTo').value, createdBy: me().id, remark: '', remarkBy: '', remarkAt: 0, createdAt: Date.now() }); })) closeModal();
  },
  remark: async function (f) {
    var id = f.dataset.id, p = $('#aPhone').value.replace(/\D/g, '');
    if (p && D.leads.some(function (l) { return l.id !== id && String(l.phone).replace(/\D/g, '') === p; })) return say('almsg', 'Another lead already has this phone number.');
    if (await W(function () { return upd('leads', id, { name: $('#aName').value.trim(), phone: $('#aPhone').value.trim(), email: $('#aEmail').value.trim(), company: $('#aCo').value.trim(), segment: $('#aSeg').value.trim(), status: $('#rSt').value, remark: $('#rTx').value.trim(), remarkBy: me().id, remarkAt: Date.now() }); })) closeModal();
  }
};
document.addEventListener('click', function (e) { var b = e.target.closest('[data-act]'); if (b && A[b.dataset.act]) A[b.dataset.act](b, e); });
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });
document.addEventListener('submit', function (e) {
  var f = e.target.closest('[data-form]'); if (!f) return; e.preventDefault();
  var b = f.querySelector('[type=submit]'); if (b) b.disabled = true;
  Promise.resolve(FORMS[f.dataset.form](f)).catch(function (x) { toast('Something went wrong. Please try again.'); }).then(function () { if (b) b.disabled = false; });
});
document.addEventListener('change', function (e) {
  var t = e.target, c = t.dataset.chg, id = t.dataset.id;
  if (c === 'owner') W(function () { return upd('leads', id, { assignedTo: t.value }); });
  else if (c === 'task') W(function () { return upd('tasks', id, { status: t.value }); });
  else if (t.id === 'fs') { F.st = t.value; drawLeads(); } else if (t.id === 'fo') { F.ow = t.value; drawLeads(); }
  else if (t.id === 'sRole') { $('#sMemRow').hidden = t.value === 'admin'; $('#sAdmRow').hidden = t.value !== 'admin'; }
  else if (t.id === 'upFile') readFile(t.files[0]);
  else if (t.id === 'selAll') { document.querySelectorAll('[data-sel]').forEach(function (x) { x.checked = t.checked; t.checked ? sel.add(x.dataset.sel) : sel.delete(x.dataset.sel); }); }
  else if (t.dataset.sel !== undefined) { t.checked ? sel.add(t.dataset.sel) : sel.delete(t.dataset.sel); }
});
document.addEventListener('input', function (e) { if (e.target.id === 'fq') { F.q = e.target.value; drawLeads(); } });
['dragover', 'dragleave', 'drop'].forEach(function (n) { document.addEventListener(n, function (e) { var d = e.target.closest && e.target.closest('#drop'); if (!d) return; e.preventDefault(); d.classList.toggle('over', n === 'dragover'); if (n === 'drop') readFile(e.dataTransfer.files[0]); }); });
boot();
})();
