/* =====================================================================
   NTPC Simhadri Car Pool — shared business engine
   Runs unchanged in the browser (demo mode) and in Node (server mode).
   All business rules live here so both modes behave identically.
   ===================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CarpoolEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSION = '1.2';

  /* ---------- small helpers ---------- */
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const hm = d => pad(d.getHours()) + ':' + pad(d.getMinutes());
  const parseYmd = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
  const isYmd = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && ymd(parseYmd(s)) === s;
  const isHm = s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
  const str = (v, max) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim().slice(0, max || 200);
  const int = (v, d) => { const n = parseInt(v, 10); return isNaN(n) ? d : n; };
  const num = (v, d) => { const n = parseFloat(v); return isNaN(n) ? d : n; };

  class AppError extends Error { constructor(msg, status) { super(msg); this.status = status || 400; } }
  const fail = (m, s) => { throw new AppError(m, s); };

  const ROLES = ['Requester', 'Provider', 'Both'];
  const SHIFTS = ['General', 'A', 'B', 'C', 'Other'];
  const PURPOSES = ['Daily commute', 'Official', 'Personal'];

  /* Approximate road km from NTPC Simhadri Main Gate and approximate GPS points —
     admin should verify (Admin → Locations → "set from my location" on site) */
  const DEFAULT_LOCATIONS = [
    { name: 'NTPC Simhadri – Main Gate', km: 0, lat: 17.5938, lng: 83.0897 },
    { name: 'NTPC Simhadri – Admin Building', km: 1, lat: 17.5918, lng: 83.0928 },
    { name: 'NTPC Township', km: 3, lat: 17.6085, lng: 83.0935 },
    { name: 'Parawada', km: 6, lat: 17.6262, lng: 83.0770 },
    { name: 'Pharma City (JNPC)', km: 7, lat: 17.6110, lng: 83.1100 },
    { name: 'Lankelapalem', km: 11, lat: 17.6447, lng: 83.0805 },
    { name: 'Anakapalli', km: 22, lat: 17.6913, lng: 83.0039 },
    { name: 'Aganampudi', km: 16, lat: 17.6690, lng: 83.1290 },
    { name: 'Kurmannapalem', km: 19, lat: 17.6600, lng: 83.1617 },
    { name: 'Gajuwaka', km: 24, lat: 17.6900, lng: 83.2090 },
    { name: 'Visakhapatnam Airport', km: 27, lat: 17.7212, lng: 83.2245 },
    { name: 'NAD Junction', km: 30, lat: 17.7440, lng: 83.2330 },
    { name: 'Pendurthi', km: 32, lat: 17.8280, lng: 83.2050 },
    { name: 'Simhachalam', km: 33, lat: 17.7665, lng: 83.2504 },
    { name: 'Visakhapatnam Railway Station', km: 36, lat: 17.7225, lng: 83.2895 },
    { name: 'RTC Complex, Dwaraka Nagar', km: 37, lat: 17.7270, lng: 83.3030 },
    { name: 'MVP Colony', km: 41, lat: 17.7430, lng: 83.3350 },
    { name: 'Madhurawada', km: 48, lat: 17.8170, lng: 83.3560 }
  ];

  const DEFAULT_SETTINGS = {
    stationName: 'NTPC Simhadri',
    defaultPassword: '{empno}@{mobile4}',
    co2PerKm: 0.15,
    maxAdvanceDays: 30,
    liveTracking: true,
    liveBeforeMin: 15,
    liveMaxMin: 120
  };

  /* ---------- identity normalisers (shared with bulk upload) ---------- */
  const empKey = e => { const s = str(e, 20).toUpperCase().replace(/\s+/g, ''); return /^\d+$/.test(s) ? String(parseInt(s, 10)) : s; };
  const normEmp = e => str(e, 20).toUpperCase().replace(/\s+/g, '').replace(/\.0$/, '');
  function normMobile(m) {
    let d = String(m == null ? '' : m).replace(/\.0$/, '').replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
    if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
    return d;
  }
  const validMobile = m => /^[6-9]\d{9}$/.test(m);
  function normRole(r) {
    const s = str(r, 40).toLowerCase();
    if (!s) return '';
    const req = /(requester|rider|passenger|seeker|^r$)/.test(s);
    const prov = /(provider|driver|owner|giver|^p$)/.test(s);
    if (/both|^b$/.test(s) || (req && prov)) return 'Both';
    if (prov) return 'Provider';
    if (req) return 'Requester';
    return null;
  }
  function normGender(g) {
    const s = str(g, 10).toLowerCase();
    if (!s) return '';
    if (s === 'm' || s === 'male') return 'M';
    if (s === 'f' || s === 'female') return 'F';
    return null;
  }
  const normRegNo = r => str(r, 16).toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

  /* ---------- bulk-upload header mapping ---------- */
  const HEADER_MAP = {
    empno: ['empno', 'employeeno', 'employeenumber', 'empid', 'employeeid', 'staffno', 'pernr', 'empcode', 'employeecode', 'empnumber'],
    name: ['name', 'employeename', 'fullname', 'empname', 'nameofemployee'],
    designation: ['designation', 'desig', 'grade', 'post'],
    dept: ['department', 'dept', 'section', 'deptname', 'departmentname'],
    mobile: ['mobile', 'mobileno', 'mobilenumber', 'phone', 'phoneno', 'contact', 'contactno', 'cell', 'cellno'],
    email: ['email', 'emailid', 'mail', 'emailaddress', 'mailid'],
    gender: ['gender', 'sex'],
    home: ['residencepickuppoint', 'residence', 'pickuppoint', 'home', 'location', 'residencelocation', 'homelocation', 'area', 'pickup', 'address'],
    role: ['role', 'usertype', 'type', 'carpoolrole', 'category', 'roleinpool'],
    regno: ['vehicleregno', 'vehicleno', 'regno', 'vehiclenumber', 'registrationno', 'vehicleregistrationno', 'carno', 'vehicleregistrationnumber'],
    model: ['vehiclemodel', 'model', 'carmodel', 'vehiclemake', 'makemodel', 'vehiclename'],
    vtype: ['vehicletype', 'vehtype', 'cartype'],
    seats: ['seatsoffered', 'seats', 'seatsavailable', 'vacantseats', 'noofseats', 'seatsforcopassengers'],
    password: ['password', 'initialpassword'],
    status: ['status', 'active', 'userstatus']
  };
  const TEMPLATE_HEADERS = ['Emp No*', 'Name*', 'Designation', 'Department*', 'Mobile*', 'Email', 'Gender (M/F)',
    'Residence / Pickup Point', 'Role* (Requester/Provider/Both)', 'Vehicle Reg No', 'Vehicle Model', 'Vehicle Type',
    'Seats Offered', 'Status (Active/Inactive)'];
  const normHeader = h => String(h == null ? '' : h).replace(/\(.*?\)/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  function mapHeaders(headers) {
    const map = {}; const unknown = [];
    headers.forEach((h, i) => {
      const n = normHeader(h); if (!n) return;
      const field = Object.keys(HEADER_MAP).find(f => HEADER_MAP[f].includes(n));
      if (field && map[field] === undefined) map[field] = i; else if (!field) unknown.push(String(h));
    });
    return { map, unknown, missing: ['empno', 'name', 'dept', 'mobile'].filter(f => map[f] === undefined) };
  }
  function rowsToRecords(rows) {
    // rows: array of arrays, first non-empty row = headers
    let hi = rows.findIndex(r => r && r.some(c => str(c)));
    if (hi < 0) return { records: [], map: {}, unknown: [], missing: ['empno', 'name', 'dept', 'mobile'] };
    const { map, unknown, missing } = mapHeaders(rows[hi]);
    const records = [];
    for (let i = hi + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      if (!r.some(c => str(c))) continue;
      const rec = { _row: i + 1 };
      Object.keys(map).forEach(f => { rec[f] = r[map[f]] == null ? '' : r[map[f]]; });
      records.push(rec);
    }
    return { records, map, unknown, missing };
  }

  /* Validate one bulk-upload / admin record. existing: Map(empKey -> user). seen: Set of keys in this file */
  function validateUserRecord(rec, existing, seen, mode) {
    const errors = [], warnings = [];
    const empno = normEmp(rec.empno);
    const key = empKey(empno);
    const name = str(rec.name, 80);
    const dept = str(rec.dept, 60);
    const mobile = normMobile(rec.mobile);
    const email = str(rec.email, 80).toLowerCase();
    let role = normRole(rec.role);
    const gender = normGender(rec.gender);
    const regno = normRegNo(rec.regno);
    let seats = str(rec.seats) === '' ? null : int(rec.seats, NaN);
    const statusRaw = str(rec.status, 20).toLowerCase();

    if (!empno) errors.push('Emp No missing');
    else if (!/^[A-Z0-9\-\/]{2,20}$/.test(empno)) errors.push('Emp No has invalid characters');
    if (!name) errors.push('Name missing');
    if (!dept) errors.push('Department missing');
    if (!mobile) errors.push('Mobile missing');
    else if (!validMobile(mobile)) errors.push('Mobile must be a 10-digit Indian mobile number');
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) warnings.push('Email looks invalid — ignored');
    if (role === null) errors.push('Role must be Requester, Provider or Both');
    if (role === '') { role = 'Both'; warnings.push('Role blank — set as Both'); }
    if (gender === null) warnings.push('Gender not recognised — left blank');
    if (regno) {
      if (seats === null) { seats = 3; if (role !== 'Requester') warnings.push('Seats blank — set to 3'); }
      else if (isNaN(seats) || seats < 1 || seats > 7) errors.push('Seats Offered must be 1–7');
    }
    if (key && seen) { if (seen.has(key)) errors.push('Duplicate Emp No in file'); else seen.add(key); }
    let active = true;
    if (statusRaw) {
      if (/^(inactive|no|n|0|false|disabled|deactivated|left|transferred)$/.test(statusRaw)) active = false;
      else if (!/^(active|yes|y|1|true|enabled)$/.test(statusRaw)) warnings.push('Status not recognised — set Active');
    }
    const ex = key && existing ? existing.get(key) : null;
    let action = ex ? 'update' : 'add';
    if (ex && mode === 'insert') { action = 'skip'; warnings.push('Already exists — skipped (Add-only mode)'); }
    if (errors.length) action = 'error';
    const pw = str(rec.password, 64);
    if (pw && pw.length < 6) warnings.push('Password under 6 characters — default rule used');
    return {
      action, errors, warnings,
      data: {
        empno, name, dept, mobile,
        designation: str(rec.designation, 60),
        email: email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : '',
        gender: gender || '', home: str(rec.home, 80), role: role || 'Both',
        vehicle: regno ? {
          regno, model: str(rec.model, 40), type: str(rec.vtype, 20) || 'Car', seats: isNaN(seats) || seats === null ? 3 : seats
        } : null,
        active, password: pw.length >= 6 ? pw : ''
      }
    };
  }

  /* ---------- initial state ---------- */
  function initialState(h, opts) {
    opts = opts || {};
    const st = {
      app: 'simhadri-carpool', version: VERSION, seq: 1000,
      settings: Object.assign({}, DEFAULT_SETTINGS),
      locations: DEFAULT_LOCATIONS.map(l => Object.assign({}, l)),
      users: [], rides: [], bookings: [], requests: [], notifs: [], sessions: {}, audit: []
    };
    const salt = h.salt();
    st.users.push({
      id: 'U1', empno: 'ADMIN', name: 'P&S Administrator', designation: 'System Admin', dept: 'Planning & Systems',
      mobile: '', email: '', gender: '', home: '', role: 'Requester', vehicle: null, isAdmin: true, active: true,
      salt, pwdHash: h.hash(opts.adminPassword || 'Admin@123', salt), mustChange: !opts.noForceChange,
      createdAt: h.now().toISOString()
    });
    return st;
  }

  /* =====================================================================
     Engine instance
     ===================================================================== */
  function create(state, h) {
    const now = () => (h.now ? h.now() : new Date());
    const today = () => ymd(now());
    let dirty = false;
    const touch = () => { dirty = true; };
    const nid = p => p + (++state.seq);
    ['audit', 'notifs', 'requests', 'bookings', 'rides'].forEach(k => { if (!state[k]) state[k] = []; });
    state.settings = Object.assign({}, DEFAULT_SETTINGS, state.settings || {});

    const userById = id => state.users.find(u => u.id === id);
    const userByKey = k => state.users.find(u => empKey(u.empno) === k);
    const isProvider = u => u.role === 'Provider' || u.role === 'Both';
    const isRequester = u => u.role === 'Requester' || u.role === 'Both';
    const audit = (u, what) => { state.audit.push({ at: now().toISOString(), by: u ? u.empno : '-', what }); if (state.audit.length > 3000) state.audit.splice(0, 500); };

    function notify(userId, text, link) {
      state.notifs.push({ id: nid('N'), u: userId, t: text, at: now().toISOString(), r: false, link: link || '' });
      if (state.notifs.length > 6000) {
        const cut = state.notifs.length - 5000; let removed = 0;
        state.notifs = state.notifs.filter(n => !(n.r && removed++ < cut));
      }
    }
    const pub = u => u ? ({ id: u.id, empno: u.empno, name: u.name, designation: u.designation || '', dept: u.dept || '', gender: u.gender || '', home: u.home || '' }) : null;
    const vehPub = u => u && u.vehicle ? { model: u.vehicle.model || '', type: u.vehicle.type || 'Car' } : null;
    const vehFull = u => u && u.vehicle ? Object.assign({}, u.vehicle) : null;
    const kmBetween = (a, b) => {
      const la = state.locations.find(l => l.name === a), lb = state.locations.find(l => l.name === b);
      if (!la || !lb) return 0;
      return Math.round(Math.abs((la.km || 0) - (lb.km || 0)));
    };
    const isPast = (date, time) => { const t = today(); return date < t || (date === t && time < hm(now())); };
    const seatsTaken = rideId => state.bookings.filter(b => b.rideId === rideId && b.status === 'Accepted').reduce((a, b) => a + b.seats, 0);
    /* ---------- live trip location (kept in memory only, never written to disk) ---------- */
    const live = new Map();
    const depMs = (date, time) => { const d = parseYmd(date); const [H, M] = time.split(':').map(Number); d.setHours(H, M, 0, 0); return d.getTime(); };
    function liveWin(o) {
      const dep = depMs(o.date, o.time), st = state.settings;
      return { start: dep - (st.liveBeforeMin || 15) * 60000, end: dep + (st.liveMaxMin || 120) * 60000 };
    }
    function liveFlag(o) {
      if (!state.settings.liveTracking || o.liveEndedAt) return '';
      const w = liveWin(o), n = now().getTime();
      if (n >= w.start && n <= w.end) return 'open';
      if (n < w.start && w.start - n < 12 * 3600000) return 'soon';
      return '';
    }
    function purgeLive() {
      const n = now().getTime();
      for (const [k, v] of live) if (n - v.t > 15 * 60000 || n > v.until) live.delete(k);
    }
    function tripCtx(u, id) {
      id = String(id || '');
      let t = null;
      if (/^R\d+$/.test(id)) {
        const r = state.rides.find(x => x.id === id);
        if (!r || r.status !== 'Open') fail('This trip is not active.', 404);
        t = { id, obj: r, driverId: r.providerId, from: r.from, to: r.to, date: r.date, time: r.time,
          pax: state.bookings.filter(b => b.rideId === r.id && b.status === 'Accepted').map(b => ({ userId: b.riderId, pickup: b.pickup || r.from, seats: b.seats })) };
      } else if (/^Q\d+$/.test(id)) {
        const q = state.requests.find(x => x.id === id);
        if (!q || q.status !== 'Confirmed') fail('This trip is not active.', 404);
        t = { id, obj: q, driverId: q.providerId, from: q.from, to: q.to, date: q.date, time: q.time, pax: [{ userId: q.riderId, pickup: q.from, seats: q.seats }] };
      } else fail('Trip not found.', 404);
      t.role = u.id === t.driverId ? 'driver' : t.pax.some(p => p.userId === u.id) ? 'passenger' : '';
      if (!t.role) fail('Live location is shared only between confirmed co-travellers.', 403);
      t.win = liveWin(t); const n = now().getTime();
      t.open = !!state.settings.liveTracking && !t.obj.liveEndedAt && n >= t.win.start && n <= t.win.end && t.pax.length > 0;
      return t;
    }
    const locPoint = name => { const l = state.locations.find(x => x.name === name); return l && l.lat != null && l.lng != null ? { name, lat: l.lat, lng: l.lng } : { name }; };

    const defaultPasswordFor = u => (state.settings.defaultPassword || '{empno}@{mobile4}')
      .replace(/\{empno\}/g, u.empno).replace(/\{mobile4\}/g, (u.mobile || '').slice(-4)).replace(/\{mobile\}/g, u.mobile || '');

    function auth(token) {
      const s = token && state.sessions[token];
      if (!s) fail('Your session has expired. Please log in again.', 401);
      const u = userById(s.u);
      if (!u || !u.active) { delete state.sessions[token]; touch(); fail('Your account is not active. Contact P&S.', 401); }
      if (now() - new Date(s.at) > 30 * 864e5) { delete state.sessions[token]; touch(); fail('Your session has expired. Please log in again.', 401); }
      return u;
    }
    function checkTrip(p, needTimeFuture) {
      const from = str(p.from, 80), to = str(p.to, 80);
      if (!from || !to) fail('Please select From and To locations.');
      if (from === to) fail('From and To cannot be the same.');
      if (!isYmd(p.date)) fail('Please select a valid date.');
      if (!isHm(p.time)) fail('Please select a valid time.');
      if (needTimeFuture && isPast(p.date, p.time)) fail('Date/time is already past.');
      if (p.date > addDays(today(), state.settings.maxAdvanceDays || 30)) fail('You can plan up to ' + (state.settings.maxAdvanceDays || 30) + ' days ahead.');
      return { from, to };
    }
    function validateVehicle(v) {
      if (!v) return null;
      const regno = normRegNo(v.regno);
      if (!regno) return null;
      if (!/^[A-Z0-9 ]{6,13}$/.test(regno)) fail('Vehicle Reg No looks invalid (e.g. AP 31 AB 1234).');
      const seats = int(v.seats, 3);
      if (seats < 1 || seats > 7) fail('Seats for co-passengers must be between 1 and 7.');
      return { regno, model: str(v.model, 40), type: str(v.type, 20) || 'Car', seats };
    }

    /* ---------------- view for the logged-in user ---------------- */
    function viewState(me) {
      const t = today(), from60 = addDays(t, -60);
      const myBk = new Map();
      state.bookings.forEach(b => { if (b.riderId === me.id && (b.status === 'Pending' || b.status === 'Accepted')) myBk.set(b.rideId, b); });

      const rides = [];
      state.rides.forEach(r => {
        const mine = r.providerId === me.id;
        const myB = myBk.get(r.id);
        const myAny = state.bookings.find(b => b.rideId === r.id && b.riderId === me.id);
        const past = isPast(r.date, r.time);
        const visible = (r.status === 'Open' && !past && r.date <= addDays(t, 60)) || ((mine || myAny) && r.date >= from60);
        if (!visible) return;
        const prov = userById(r.providerId);
        const left = r.seats - seatsTaken(r.id);
        const o = {
          id: r.id, from: r.from, to: r.to, date: r.date, time: r.time, shift: r.shift, seats: r.seats, seatsLeft: left,
          via: r.via, km: r.km, womenOnly: !!r.womenOnly, autoAccept: !!r.autoAccept, purpose: r.purpose, notes: r.notes,
          status: r.status, past, mine, provider: pub(prov), vehicle: vehPub(prov), seriesId: r.seriesId || ''
        };
        if (mine) {
          o.bookings = state.bookings.filter(b => b.rideId === r.id).map(b => {
            const ru = userById(b.riderId);
            return { id: b.id, rider: pub(ru), mobile: (b.status === 'Pending' || b.status === 'Accepted') && ru ? ru.mobile : '', seats: b.seats, pickup: b.pickup, note: b.note, status: b.status, at: b.createdAt };
          });
        }
        const bAny = myB || myAny;
        if (r.status === 'Open' && ((mine && state.bookings.some(b => b.rideId === r.id && b.status === 'Accepted')) || (bAny && bAny.status === 'Accepted'))) {
          o.live = liveFlag(r); if (o.live) o.liveFrom = hm(new Date(liveWin(r).start));
        }
        if (bAny) {
          o.myBooking = { id: bAny.id, status: bAny.status, seats: bAny.seats, pickup: bAny.pickup, reply: bAny.reply || '' };
          if (bAny.status === 'Accepted' && prov) { o.contact = prov.mobile; o.vehicle = vehFull(prov); }
        }
        rides.push(o);
      });

      const requests = [];
      state.requests.forEach(q => {
        const mine = q.riderId === me.id, asProv = q.providerId === me.id;
        const past = isPast(q.date, q.time);
        let status = q.status;
        if (past && (status === 'Open' || status === 'Offered')) status = 'Expired';
        const visible = (q.status === 'Open' && !past && !mine) || ((mine || asProv) && q.date >= from60);
        if (!visible) return;
        const rider = userById(q.riderId), prov = q.providerId ? userById(q.providerId) : null;
        const o = {
          id: q.id, from: q.from, to: q.to, date: q.date, time: q.time, flex: q.flex, seats: q.seats, purpose: q.purpose,
          notes: q.notes, womenOnly: !!q.womenOnly, status, past, mine, asProvider: asProv, rider: pub(rider), km: q.km,
          provider: prov ? pub(prov) : null, vehicle: prov ? vehPub(prov) : null, offerNote: q.offerNote || ''
        };
        if (mine && prov && (q.status === 'Offered' || q.status === 'Confirmed')) { o.contact = prov.mobile; o.vehicle = q.status === 'Confirmed' ? vehFull(prov) : vehPub(prov); }
        if (asProv && q.status === 'Confirmed' && rider) o.contact = rider.mobile;
        if (q.status === 'Confirmed') { o.live = liveFlag(q); if (o.live) o.liveFrom = hm(new Date(liveWin(q).start)); }
        requests.push(o);
      });

      const mineNotifs = state.notifs.filter(n => n.u === me.id).slice(-40).reverse();
      const todayRides = state.rides.filter(r => r.status === 'Open' && r.date === t && !isPast(r.date, r.time));
      // personal impact this month
      const m0 = t.slice(0, 8) + '01';
      let myKm = 0, myTrips = 0;
      state.bookings.forEach(b => {
        if (b.status !== 'Accepted') return; const r = state.rides.find(x => x.id === b.rideId);
        if (!r || r.status === 'Cancelled' || r.date < m0 || r.date > t) return;
        if (b.riderId === me.id || r.providerId === me.id) { myTrips++; myKm += (r.km || 0) * (r.providerId === me.id ? b.seats : 1); }
      });
      state.requests.forEach(q => {
        if (q.status !== 'Confirmed' || q.date < m0 || q.date > t) return;
        if (q.riderId === me.id || q.providerId === me.id) { myTrips++; myKm += (q.km || 0) * (q.providerId === me.id ? q.seats : 1); }
      });

      return {
        app: state.app, version: VERSION, serverTime: now().toISOString(), today: t,
        me: Object.assign(pub(me), { mobile: me.mobile, email: me.email || '', role: me.role, isAdmin: !!me.isAdmin, vehicle: vehFull(me), mustChange: !!me.mustChange || !me.pwdHash }),
        settings: { stationName: state.settings.stationName, co2PerKm: state.settings.co2PerKm, maxAdvanceDays: state.settings.maxAdvanceDays, liveTracking: !!state.settings.liveTracking, liveBeforeMin: state.settings.liveBeforeMin, liveMaxMin: state.settings.liveMaxMin },
        locations: state.locations.slice(),
        rides, requests,
        notifs: mineNotifs, unread: state.notifs.filter(n => n.u === me.id && !n.r).length,
        stats: {
          ridesToday: todayRides.length,
          seatsToday: todayRides.reduce((a, r) => a + Math.max(0, r.seats - seatsTaken(r.id)), 0),
          openRequests: state.requests.filter(q => q.status === 'Open' && !isPast(q.date, q.time)).length,
          myTripsMonth: myTrips, myKmMonth: myKm, myCo2Month: Math.round(myKm * (state.settings.co2PerKm || 0) * 10) / 10
        }
      };
    }

    /* ---------------- reports ---------------- */
    function pooledItems(from, to) {
      const items = [];
      state.bookings.forEach(b => {
        if (b.status !== 'Accepted') return;
        const r = state.rides.find(x => x.id === b.rideId);
        if (!r || r.status === 'Cancelled' || r.date < from || r.date > to) return;
        items.push({ kind: 'Ride offer', date: r.date, time: r.time, from: r.from, to: r.to, km: r.km || 0, seats: b.seats, providerId: r.providerId, riderId: b.riderId, purpose: r.purpose });
      });
      state.requests.forEach(q => {
        if (q.status !== 'Confirmed' || q.date < from || q.date > to) return;
        items.push({ kind: 'Ride request', date: q.date, time: q.time, from: q.from, to: q.to, km: q.km || 0, seats: q.seats, providerId: q.providerId, riderId: q.riderId, purpose: q.purpose });
      });
      items.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      return items;
    }
    function report(p) {
      const t = today();
      const from = isYmd(p.from) ? p.from : t.slice(0, 8) + '01';
      const to = isYmd(p.to) ? p.to : t;
      const f = state.settings.co2PerKm || 0;
      const items = pooledItems(from, to);
      const rides = state.rides.filter(r => r.status !== 'Cancelled' && r.date >= from && r.date <= to);
      const reqs = state.requests.filter(q => q.date >= from && q.date <= to && q.status !== 'Cancelled');
      const seatsFilled = items.reduce((a, i) => a + i.seats, 0);
      const seatsOfferedRides = rides.reduce((a, r) => a + r.seats, 0);
      const filledOnRides = items.filter(i => i.kind === 'Ride offer').reduce((a, i) => a + i.seats, 0);
      const carKm = items.reduce((a, i) => a + i.km * i.seats, 0);
      const riders = new Set(items.map(i => i.riderId)), provs = new Set(items.map(i => i.providerId));
      const active = state.users.filter(u => u.active && !(u.isAdmin && u.empno === 'ADMIN'));
      // daily
      const days = []; let d = from, guard = 0;
      while (d <= to && guard++ < 92) { days.push(d); d = addDays(d, 1); }
      const daily = days.map(day => ({ date: day, seats: items.filter(i => i.date === day).reduce((a, i) => a + i.seats, 0), rides: rides.filter(r => r.date === day).length }));
      // routes
      const routeMap = {};
      items.forEach(i => { const k = i.from + ' → ' + i.to; routeMap[k] = routeMap[k] || { route: k, trips: 0, seats: 0, km: 0 }; routeMap[k].trips++; routeMap[k].seats += i.seats; routeMap[k].km += i.km * i.seats; });
      const routes = Object.values(routeMap).sort((a, b) => b.seats - a.seats).slice(0, 10);
      // departments
      const deptMap = {};
      active.forEach(u => { const k = u.dept || '—'; deptMap[k] = deptMap[k] || { dept: k, users: 0, providers: 0, asProvider: 0, asPassenger: 0 }; deptMap[k].users++; if (isProvider(u)) deptMap[k].providers++; });
      items.forEach(i => {
        const pu = userById(i.providerId), ru = userById(i.riderId);
        if (pu && deptMap[pu.dept || '—']) deptMap[pu.dept || '—'].asProvider += i.seats;
        if (ru && deptMap[ru.dept || '—']) deptMap[ru.dept || '—'].asPassenger += i.seats;
      });
      const depts = Object.values(deptMap).sort((a, b) => (b.asProvider + b.asPassenger) - (a.asProvider + a.asPassenger) || b.users - a.users);
      // top providers
      const pm = {};
      items.forEach(i => { pm[i.providerId] = pm[i.providerId] || { seats: 0, km: 0, trips: 0 }; pm[i.providerId].seats += i.seats; pm[i.providerId].km += i.km * i.seats; pm[i.providerId].trips++; });
      const topProviders = Object.keys(pm).map(id => { const u = userById(id); return { empno: u ? u.empno : '', name: u ? u.name : '?', dept: u ? u.dept : '', seats: pm[id].seats, km: pm[id].km }; })
        .sort((a, b) => b.seats - a.seats || b.km - a.km).slice(0, 10);
      return {
        from, to, factor: f,
        kpi: {
          users: active.length, providers: active.filter(isProvider).length, requesters: active.filter(isRequester).length,
          ridesOffered: rides.length, seatsOffered: seatsOfferedRides, seatsFilled, fillRate: seatsOfferedRides ? Math.round(filledOnRides * 100 / seatsOfferedRides) : 0,
          requestsPosted: reqs.length, requestsMatched: reqs.filter(q => q.status === 'Confirmed').length,
          uniqueRiders: riders.size, uniqueProviders: provs.size, carKm, co2: Math.round(carKm * f)
        },
        daily, routes, depts, topProviders
      };
    }
    function tripLog(p) {
      const t = today();
      const from = isYmd(p.from) ? p.from : t.slice(0, 8) + '01';
      const to = isYmd(p.to) ? p.to : t;
      return pooledItems(from, to).map(i => {
        const pu = userById(i.providerId) || {}, ru = userById(i.riderId) || {};
        return {
          date: i.date, time: i.time, source: i.kind, from: i.from, to: i.to, km: i.km, seats: i.seats, purpose: i.purpose || '',
          providerEmp: pu.empno || '', providerName: pu.name || '', providerDept: pu.dept || '', vehicle: pu.vehicle ? (pu.vehicle.regno + ' ' + (pu.vehicle.model || '')).trim() : '',
          riderEmp: ru.empno || '', riderName: ru.name || '', riderDept: ru.dept || '', status: i.date < t ? 'Completed' : 'Scheduled'
        };
      });
    }

    function applyUserData(u, d, byAdmin) {
      u.empno = d.empno; u.name = d.name; u.designation = d.designation; u.dept = d.dept; u.mobile = d.mobile;
      u.email = d.email; u.gender = d.gender; u.home = d.home; u.role = d.role;
      if (d.vehicle) u.vehicle = d.vehicle; else if (d.role === 'Requester' && byAdmin) u.vehicle = u.vehicle || null;
      if (typeof d.active === 'boolean') u.active = d.active;
      u.updatedAt = now().toISOString();
    }
    const adminUserView = u => ({
      id: u.id, empno: u.empno, name: u.name, designation: u.designation || '', dept: u.dept || '', mobile: u.mobile || '', email: u.email || '',
      gender: u.gender || '', home: u.home || '', role: u.role, vehicle: vehFull(u), isAdmin: !!u.isAdmin, active: !!u.active,
      firstLoginPending: !u.pwdHash, lastLogin: u.lastLogin || '', createdAt: u.createdAt || '',
      locked: u.lockUntil && new Date(u.lockUntil) > now()
    });

    /* ---------------- action handlers ---------------- */
    const A = {};
    function loginHint() {
      const rule = state.settings.defaultPassword || '{empno}@{mobile4}';
      const ex = rule.replace(/\{empno\}/g, '1234').replace(/\{mobile4\}/g, '6789').replace(/\{mobile\}/g, '9876546789');
      const words = rule.replace(/\{empno\}/g, '‹Emp No›').replace(/\{mobile4\}/g, '‹last 4 digits of your mobile›').replace(/\{mobile\}/g, '‹10-digit mobile›');
      return { words, example: ex };
    }
    A.ping = () => ({ app: state.app, version: VERSION, server: true, loginHint: loginHint() });

    A.login = (_, p) => {
      const k = empKey(p.empno);
      if (!k) fail('Please enter your Emp No.', 400);
      const u = userByKey(k);
      if (!u) fail('Emp No ' + normEmp(p.empno) + ' is not registered in the car pool. Please contact P&S.', 401);
      if (!u.active) fail('Your car pool account is inactive. Please contact P&S.', 403);
      if (u.lockUntil && new Date(u.lockUntil) > now()) {
        const mins = Math.max(1, Math.ceil((new Date(u.lockUntil) - now()) / 60000));
        fail('Too many wrong attempts — try again in ' + mins + ' min, or ask P&S to reset your password.', 429);
      }
      const ok = passwordOk(u, p.password, p.empno);
      if (!ok) {
        u.failCount = (u.failCount || 0) + 1;
        let left = 5 - u.failCount;
        if (u.failCount >= 5) { u.lockUntil = new Date(now().getTime() + 10 * 60000).toISOString(); u.failCount = 0; left = 0; }
        touch();
        const hint = loginHint();
        fail('Incorrect password.' + (!u.pwdHash ? ' This is your first login — use the default password: ' + hint.words + ' (e.g. ' + hint.example + ').' : '') +
          (left > 0 ? ' ' + left + ' attempt' + (left === 1 ? '' : 's') + ' left.' : ' Account locked for 10 minutes.'), 401);
      }
      u.failCount = 0; u.lockUntil = ''; u.lastLogin = now().toISOString();
      const cutoff = now().getTime() - 30 * 864e5;
      Object.keys(state.sessions).forEach(tk => { if (new Date(state.sessions[tk].at).getTime() < cutoff) delete state.sessions[tk]; });
      const token = h.token();
      state.sessions[token] = { u: u.id, at: now().toISOString() };
      touch();
      return { token, mustChange: !!u.mustChange || !u.pwdHash };
    };
    function passwordOk(u, raw, typedEmp) {
      const pw = String(raw == null ? '' : raw);
      if (u.pwdHash) return h.hash(pw, u.salt) === u.pwdHash || (pw.trim() !== pw && h.hash(pw.trim(), u.salt) === u.pwdHash);
      const t = pw.trim();
      return t !== '' && [u.empno, empKey(u.empno), normEmp(typedEmp || ''), empKey(u.empno).padStart(6, '0')]
        .some(e => e && t === defaultPasswordFor(Object.assign({}, u, { empno: e })).trim());
    }
    A.logout = (token) => { if (token && state.sessions[token]) { delete state.sessions[token]; touch(); } return {}; };
    A.changePassword = (token, p) => {
      const u = auth(token);
      const cur = String(p.current || '');
      const sess = state.sessions[token];
      const firstLogin = (u.mustChange || !u.pwdHash) && sess && now() - new Date(sess.at) < 30 * 60000;
      if (!firstLogin && !passwordOk(u, cur)) fail('Current password is incorrect.');
      const np = String(p.next || '');
      if (np.length < 8 || !/[A-Za-z]/.test(np) || !/\d/.test(np)) fail('New password must be at least 8 characters with letters and numbers.');
      if (np === cur || (!u.pwdHash && passwordOk(u, np))) fail('New password must be different from the default password.');
      u.salt = h.salt(); u.pwdHash = h.hash(np, u.salt); u.mustChange = false; touch();
      return {};
    };
    A.state = (token) => viewState(auth(token));

    // everything below needs a fully set-up account
    const live_user = token => { const u = auth(token); if (u.mustChange || !u.pwdHash) fail('Please change your password first.', 403); return u; };

    A.updateProfile = (token, p) => {
      const u = live_user(token);
      const mobile = normMobile(p.mobile);
      if (!validMobile(mobile)) fail('Enter a valid 10-digit mobile number.');
      const role = ROLES.includes(p.role) ? p.role : u.role;
      const vehicle = validateVehicle(p.vehicle);
      const g = normGender(p.gender);
      if (role !== u.role && (u.role === 'Provider' || u.role === 'Both') && role === 'Requester') {
        const open = state.rides.filter(r => r.providerId === u.id && r.status === 'Open' && !isPast(r.date, r.time));
        if (open.length) fail('Cancel your ' + open.length + ' upcoming ride offer(s) before switching to Requester.');
      }
      u.mobile = mobile; u.email = str(p.email, 80).toLowerCase(); u.home = str(p.home, 80); u.gender = g || '';
      u.role = role; u.vehicle = vehicle; u.updatedAt = now().toISOString();
      touch(); return {};
    };

    A.createRide = (token, p) => {
      const u = live_user(token);
      if (!isProvider(u)) fail('Only Service Providers can offer rides. Update your role in Profile.', 403);
      if (!u.vehicle) fail('Add your vehicle details in Profile first.');
      const { from, to } = checkTrip(p, true);
      const seats = int(p.seats, 0);
      if (seats < 1 || seats > u.vehicle.seats) fail('Seats must be between 1 and ' + u.vehicle.seats + ' (your vehicle setting).');
      const womenOnly = !!p.womenOnly;
      const shift = SHIFTS.includes(p.shift) ? p.shift : 'Other';
      const purpose = PURPOSES.includes(p.purpose) ? p.purpose : 'Daily commute';
      const km = p.km === '' || p.km == null ? kmBetween(from, to) : Math.max(0, Math.min(500, Math.round(num(p.km, 0))));
      let dates = [p.date];
      const repeat = p.repeat || 'none';
      if (repeat !== 'none') {
        if (!isYmd(p.until) || p.until < p.date) fail('Select a valid "Repeat until" date.');
        const lim = addDays(today(), state.settings.maxAdvanceDays || 30);
        dates = []; let d = p.date, g = 0;
        while (d <= p.until && d <= lim && g++ < 62) {
          const wd = parseYmd(d).getDay();
          if (repeat === 'daily' || (repeat === 'monfri' && wd >= 1 && wd <= 5) || (repeat === 'monsat' && wd >= 1)) dates.push(d);
          d = addDays(d, 1);
        }
        if (!dates.length) fail('No dates match the repeat pattern.');
      }
      const seriesId = dates.length > 1 ? nid('S') : '';
      let created = 0, skipped = 0;
      dates.forEach(d => {
        if (isPast(d, p.time)) { skipped++; return; }
        const dup = state.rides.find(r => r.providerId === u.id && r.date === d && r.time === p.time && r.status === 'Open');
        if (dup) { skipped++; return; }
        state.rides.push({
          id: nid('R'), providerId: u.id, from, to, date: d, time: p.time, shift, seats, via: str(p.via, 120), km,
          womenOnly, autoAccept: !!p.autoAccept, purpose, notes: str(p.notes, 200), status: 'Open', seriesId,
          createdAt: now().toISOString()
        });
        created++;
      });
      if (!created) fail('You already have a ride at that time.');
      touch(); return { created, skipped };
    };
    A.cancelRide = (token, p) => {
      const u = live_user(token);
      const r = state.rides.find(x => x.id === p.id);
      if (!r || (r.providerId !== u.id && !u.isAdmin)) fail('Ride not found.', 404);
      if (r.status !== 'Open') fail('This ride is already ' + r.status.toLowerCase() + '.');
      const targets = p.series && r.seriesId ? state.rides.filter(x => x.seriesId === r.seriesId && x.status === 'Open' && !isPast(x.date, x.time)) : [r];
      targets.forEach(x => {
        x.status = 'Cancelled'; x.cancelReason = str(p.reason, 120);
        state.bookings.filter(b => b.rideId === x.id && (b.status === 'Pending' || b.status === 'Accepted')).forEach(b => {
          b.status = 'Ride cancelled'; b.updatedAt = now().toISOString();
          notify(b.riderId, u.name + ' cancelled the ride ' + x.from + ' → ' + x.to + ' on ' + fmtD(x.date) + ' ' + x.time + (x.cancelReason ? ' (' + x.cancelReason + ')' : '') + '.', 'trips');
        });
      });
      touch(); return { cancelled: targets.length };
    };

    A.requestSeat = (token, p) => {
      const u = live_user(token);
      if (!isRequester(u)) fail('Only Requesters can book seats. Update your role in Profile.', 403);
      const r = state.rides.find(x => x.id === p.rideId);
      if (!r || r.status !== 'Open') fail('This ride is no longer available.');
      if (r.providerId === u.id) fail('You cannot book your own ride.');
      if (isPast(r.date, r.time)) fail('This ride has already departed.');
      if (r.womenOnly && u.gender !== 'F') fail('This ride is for women co-passengers only.');
      if (state.bookings.find(b => b.rideId === r.id && b.riderId === u.id && (b.status === 'Pending' || b.status === 'Accepted'))) fail('You have already requested this ride.');
      const seats = int(p.seats, 1);
      const left = r.seats - seatsTaken(r.id);
      if (seats < 1 || seats > left) fail(left ? 'Only ' + left + ' seat(s) left.' : 'This ride is full.');
      const status = r.autoAccept ? 'Accepted' : 'Pending';
      const b = { id: nid('B'), rideId: r.id, riderId: u.id, seats, pickup: str(p.pickup, 80) || r.from, note: str(p.note, 160), status, createdAt: now().toISOString() };
      state.bookings.push(b);
      notify(r.providerId, u.name + ' (' + u.dept + ') ' + (status === 'Accepted' ? 'booked ' : 'requests ') + seats + ' seat(s) on your ride ' + r.from + ' → ' + r.to + ', ' + fmtD(r.date) + ' ' + r.time + '.', 'trips');
      if (status === 'Accepted') notify(u.id, 'Seat confirmed: ' + r.from + ' → ' + r.to + ', ' + fmtD(r.date) + ' ' + r.time + '.', 'trips');
      touch(); return { status };
    };
    A.respondBooking = (token, p) => {
      const u = live_user(token);
      const b = state.bookings.find(x => x.id === p.id);
      const r = b && state.rides.find(x => x.id === b.rideId);
      if (!b || !r || r.providerId !== u.id) fail('Booking not found.', 404);
      if (b.status !== 'Pending') fail('This booking is already ' + b.status.toLowerCase() + '.');
      if (p.accept) {
        const left = r.seats - seatsTaken(r.id);
        if (b.seats > left) fail('Not enough seats left (' + left + ').');
        b.status = 'Accepted';
      } else b.status = 'Rejected';
      b.reply = str(p.reply, 120); b.updatedAt = now().toISOString();
      notify(b.riderId, u.name + (p.accept ? ' accepted' : ' declined') + ' your seat request for ' + r.from + ' → ' + r.to + ', ' + fmtD(r.date) + ' ' + r.time + (b.reply ? ' — "' + b.reply + '"' : '') + '.', 'trips');
      touch(); return { status: b.status };
    };
    A.cancelBooking = (token, p) => {
      const u = live_user(token);
      const b = state.bookings.find(x => x.id === p.id);
      if (!b || b.riderId !== u.id) fail('Booking not found.', 404);
      if (b.status !== 'Pending' && b.status !== 'Accepted') fail('This booking cannot be cancelled now.');
      const r = state.rides.find(x => x.id === b.rideId);
      b.status = 'Cancelled'; b.updatedAt = now().toISOString();
      if (r) notify(r.providerId, u.name + ' cancelled their seat on ' + r.from + ' → ' + r.to + ', ' + fmtD(r.date) + ' ' + r.time + '.', 'trips');
      touch(); return {};
    };

    A.createRequest = (token, p) => {
      const u = live_user(token);
      if (!isRequester(u)) fail('Only Requesters can post ride requests.', 403);
      const { from, to } = checkTrip(p, true);
      const seats = int(p.seats, 1);
      if (seats < 1 || seats > 4) fail('Seats must be between 1 and 4.');
      if (p.womenOnly && u.gender !== 'F') fail('"Women only" is available for women employees (set Gender in Profile).');
      if (state.requests.find(q => q.riderId === u.id && q.date === p.date && q.time === p.time && (q.status === 'Open' || q.status === 'Offered' || q.status === 'Confirmed'))) fail('You already have a request at that time.');
      const q = {
        id: nid('Q'), riderId: u.id, from, to, date: p.date, time: p.time, flex: Math.max(0, Math.min(120, int(p.flex, 15))), seats,
        purpose: PURPOSES.includes(p.purpose) ? p.purpose : 'Daily commute', notes: str(p.notes, 200), womenOnly: !!p.womenOnly,
        km: kmBetween(from, to), status: 'Open', providerId: '', createdAt: now().toISOString()
      };
      state.requests.push(q);
      // alert providers who already run a ride on that date along the same corridor
      const seen = new Set();
      state.rides.filter(r => r.status === 'Open' && r.date === q.date && r.from === q.from && r.to === q.to && r.providerId !== u.id).forEach(r => {
        if (seen.has(r.providerId)) return; seen.add(r.providerId);
        notify(r.providerId, 'New ride request on your route ' + q.from + ' → ' + q.to + ', ' + fmtD(q.date) + ' ' + q.time + ' by ' + u.name + '.', 'requests');
      });
      touch(); return { id: q.id };
    };
    A.cancelRequest = (token, p) => {
      const u = live_user(token);
      const q = state.requests.find(x => x.id === p.id);
      if (!q || q.riderId !== u.id) fail('Request not found.', 404);
      if (!['Open', 'Offered', 'Confirmed'].includes(q.status)) fail('This request is already ' + q.status.toLowerCase() + '.');
      if (q.providerId) notify(q.providerId, u.name + ' cancelled the ride request ' + q.from + ' → ' + q.to + ', ' + fmtD(q.date) + ' ' + q.time + '.', 'trips');
      q.status = 'Cancelled'; touch(); return {};
    };
    A.offerLift = (token, p) => {
      const u = live_user(token);
      if (!isProvider(u) || !u.vehicle) fail('Only Service Providers with a vehicle can offer a lift.', 403);
      const q = state.requests.find(x => x.id === p.id);
      if (!q || q.status !== 'Open') fail('This request is no longer open.');
      if (q.riderId === u.id) fail('This is your own request.');
      if (isPast(q.date, q.time)) fail('This request has expired.');
      if (q.womenOnly && u.gender !== 'F') fail('The requester has asked for women co-passengers/driver only.');
      q.status = 'Offered'; q.providerId = u.id; q.offerNote = str(p.note, 160); q.offeredAt = now().toISOString();
      notify(q.riderId, u.name + ' (' + u.dept + ') offered you a lift for ' + q.from + ' → ' + q.to + ', ' + fmtD(q.date) + ' ' + q.time + '. Please confirm.', 'trips');
      touch(); return {};
    };
    A.respondOffer = (token, p) => {
      const u = live_user(token);
      const q = state.requests.find(x => x.id === p.id);
      if (!q || q.riderId !== u.id) fail('Request not found.', 404);
      if (q.status !== 'Offered') fail('There is no pending offer on this request.');
      const pid = q.providerId;
      if (p.accept) { q.status = 'Confirmed'; notify(pid, u.name + ' confirmed your lift offer: ' + q.from + ' → ' + q.to + ', ' + fmtD(q.date) + ' ' + q.time + '.', 'trips'); }
      else { q.status = 'Open'; q.providerId = ''; q.offerNote = ''; notify(pid, u.name + ' declined your lift offer for ' + fmtD(q.date) + ' ' + q.time + '.', 'trips'); }
      touch(); return { status: q.status };
    };
    A.withdrawOffer = (token, p) => {
      const u = live_user(token);
      const q = state.requests.find(x => x.id === p.id);
      if (!q || q.providerId !== u.id) fail('Offer not found.', 404);
      if (q.status !== 'Offered' && q.status !== 'Confirmed') fail('Nothing to withdraw.');
      notify(q.riderId, u.name + ' withdrew the lift for ' + q.from + ' → ' + q.to + ', ' + fmtD(q.date) + ' ' + q.time + '. Your request is open again.', 'trips');
      q.status = 'Open'; q.providerId = ''; q.offerNote = '';
      touch(); return {};
    };
    A.readNotifs = (token) => {
      const u = auth(token);
      state.notifs.forEach(n => { if (n.u === u.id && !n.r) n.r = true; });
      touch(); return {};
    };

    /* ---------------- live trip location ---------------- */
    A.liveShare = (token, p) => {
      const u = live_user(token);
      const t = tripCtx(u, p.id);
      if (!t.open) {
        const n = now().getTime();
        fail(!state.settings.liveTracking ? 'Live tracking is switched off by the administrator.' : t.obj.liveEndedAt ? 'This trip has ended.' : !t.pax.length ? 'No confirmed passengers on this trip.' : n < t.win.start ? 'Live sharing opens ' + (state.settings.liveBeforeMin || 15) + ' min before departure.' : 'Live sharing has closed for this trip.', 409);
      }
      const lat = num(p.lat, NaN), lng = num(p.lng, NaN);
      if (!(lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) fail('Invalid location.');
      purgeLive();
      live.set(t.id + '|' + u.id, { lat, lng, acc: Math.round(num(p.acc, 0)), spd: num(p.spd, 0) || 0, hdg: num(p.hdg, NaN), t: now().getTime(), until: t.win.end });
      return { until: new Date(t.win.end).toISOString() };
    };
    A.liveStop = (token, p) => { const u = live_user(token); live.delete(String(p.id) + '|' + u.id); return {}; };
    A.liveEnd = (token, p) => {
      const u = live_user(token);
      const t = tripCtx(u, p.id);
      if (t.role !== 'driver') { live.delete(t.id + '|' + u.id); return { stopped: true }; }
      t.obj.liveEndedAt = now().toISOString();
      for (const k of Array.from(live.keys())) if (k.startsWith(t.id + '|')) live.delete(k);
      touch(); return { ended: true };
    };
    A.liveStatus = (token, p) => {
      const u = live_user(token);
      const t = tripCtx(u, p.id);
      purgeLive();
      const pos = uid => { if (!t.open) return null; const v = live.get(t.id + '|' + uid); return v ? { lat: v.lat, lng: v.lng, acc: v.acc, spd: v.spd, hdg: isNaN(v.hdg) ? null : v.hdg, at: new Date(v.t).toISOString() } : null; };
      const d = userById(t.driverId);
      return {
        id: t.id, role: t.role, from: locPoint(t.from), to: locPoint(t.to), date: t.date, time: t.time,
        open: t.open, ended: !!t.obj.liveEndedAt, enabled: !!state.settings.liveTracking,
        start: new Date(t.win.start).toISOString(), end: new Date(t.win.end).toISOString(), serverTime: now().toISOString(),
        driver: { id: d.id, name: d.name, dept: d.dept, empno: d.empno, mobile: d.mobile, vehicle: vehFull(d), pos: pos(d.id), me: d.id === u.id },
        pax: t.pax.filter(x => t.role === 'driver' || x.userId === u.id).map(x => {
          const pu = userById(x.userId) || {};
          return { id: x.userId, name: pu.name, dept: pu.dept, empno: pu.empno, mobile: t.role === 'driver' ? pu.mobile : '', pickup: locPoint(x.pickup), seats: x.seats, pos: pos(x.userId), me: x.userId === u.id };
        }),
        paxTotal: t.pax.length,
        meSharing: live.has(t.id + '|' + u.id)
      };
    };

    /* ---------------- admin ---------------- */
    const admin = token => { const u = live_user(token); if (!u.isAdmin) fail('Admin access only.', 403); return u; };
    A.adminUsers = (token) => { admin(token); return { users: state.users.map(adminUserView), settings: Object.assign({}, state.settings) }; };
    A.adminSaveUser = (token, p) => {
      const me = admin(token);
      const existing = new Map(state.users.filter(u => u.id !== p.id).map(u => [empKey(u.empno), u]));
      const rec = Object.assign({}, p, { regno: p.vehicle && p.vehicle.regno, model: p.vehicle && p.vehicle.model, vtype: p.vehicle && p.vehicle.type, seats: p.vehicle && p.vehicle.seats, status: p.active === false ? 'Inactive' : 'Active' });
      const v = validateUserRecord(rec, existing, null, 'upsert');
      if (v.errors.length) fail(v.errors.join('; '));
      if (existing.has(empKey(v.data.empno))) fail('Another user already has Emp No ' + v.data.empno + '.');
      let u;
      if (p.id) { u = userById(p.id); if (!u) fail('User not found.', 404); }
      else { u = { id: nid('U'), salt: '', pwdHash: '', mustChange: true, createdAt: now().toISOString() }; state.users.push(u); }
      if (u.id === me.id && p.active === false) fail('You cannot deactivate your own account.');
      applyUserData(u, v.data, true);
      if (!v.data.vehicle && v.data.role === 'Requester') u.vehicle = u.vehicle && p.keepVehicle ? u.vehicle : null;
      if (typeof p.isAdmin === 'boolean' && u.id !== me.id) u.isAdmin = p.isAdmin;
      if (!u.active) Object.keys(state.sessions).forEach(tk => { if (state.sessions[tk].u === u.id) delete state.sessions[tk]; });
      audit(me, (p.id ? 'Edited' : 'Added') + ' user ' + u.empno);
      touch(); return { id: u.id, defaultPassword: u.pwdHash ? '' : defaultPasswordFor(u) };
    };
    A.adminBulkUsers = (token, p) => {
      const me = admin(token);
      const mode = p.mode === 'insert' ? 'insert' : 'upsert';
      const rows = Array.isArray(p.records) ? p.records.slice(0, 5000) : [];
      if (!rows.length) fail('No rows to import.');
      const existing = new Map(state.users.map(u => [empKey(u.empno), u]));
      const seen = new Set();
      let added = 0, updated = 0, skipped = 0; const errors = [];
      rows.forEach((rec, i) => {
        const v = validateUserRecord(rec, existing, seen, mode);
        const rowNo = rec._row || i + 2;
        if (v.action === 'error') { errors.push({ row: rowNo, empno: v.data.empno, msg: v.errors.join('; ') }); return; }
        if (v.action === 'skip') { skipped++; return; }
        if (v.action === 'update') {
          const u = existing.get(empKey(v.data.empno));
          if (u.id === me.id && !v.data.active) { errors.push({ row: rowNo, empno: v.data.empno, msg: 'Cannot deactivate yourself' }); return; }
          applyUserData(u, v.data, true);
          if (!u.active) Object.keys(state.sessions).forEach(tk => { if (state.sessions[tk].u === u.id) delete state.sessions[tk]; });
          updated++;
        } else {
          const u = { id: nid('U'), salt: '', pwdHash: '', mustChange: true, isAdmin: false, createdAt: now().toISOString() };
          applyUserData(u, v.data, true);
          if (v.data.password) { u.salt = h.salt(); u.pwdHash = h.hash(v.data.password, u.salt); u.mustChange = true; }
          state.users.push(u); existing.set(empKey(u.empno), u); added++;
        }
      });
      audit(me, 'Bulk upload: ' + added + ' added, ' + updated + ' updated, ' + skipped + ' skipped, ' + errors.length + ' errors');
      touch();
      return { added, updated, skipped, errors, rule: state.settings.defaultPassword };
    };
    A.adminResetPassword = (token, p) => {
      const me = admin(token);
      const u = userById(p.id); if (!u) fail('User not found.', 404);
      u.pwdHash = ''; u.salt = ''; u.mustChange = true; u.failCount = 0; u.lockUntil = '';
      Object.keys(state.sessions).forEach(tk => { if (state.sessions[tk].u === u.id) delete state.sessions[tk]; });
      audit(me, 'Reset password of ' + u.empno);
      touch(); return { defaultPassword: defaultPasswordFor(u) };
    };
    A.adminSetActive = (token, p) => {
      const me = admin(token);
      const u = userById(p.id); if (!u) fail('User not found.', 404);
      if (u.id === me.id) fail('You cannot deactivate your own account.');
      u.active = !!p.active;
      if (!u.active) {
        Object.keys(state.sessions).forEach(tk => { if (state.sessions[tk].u === u.id) delete state.sessions[tk]; });
        state.rides.filter(r => r.providerId === u.id && r.status === 'Open' && !isPast(r.date, r.time)).forEach(r => {
          r.status = 'Cancelled'; r.cancelReason = 'Provider deactivated';
          state.bookings.filter(b => b.rideId === r.id && (b.status === 'Pending' || b.status === 'Accepted')).forEach(b => {
            b.status = 'Ride cancelled'; notify(b.riderId, 'Ride ' + r.from + ' → ' + r.to + ' on ' + fmtD(r.date) + ' was withdrawn by admin.', 'trips');
          });
        });
      }
      audit(me, (u.active ? 'Activated ' : 'Deactivated ') + u.empno);
      touch(); return {};
    };
    A.adminSetRole = (token, p) => {
      const me = admin(token);
      if (!ROLES.includes(p.role)) fail('Choose Requester, Provider or Both.');
      const ids = Array.isArray(p.ids) ? new Set(p.ids) : null;
      let n = 0;
      state.users.forEach(u => {
        if (u.empno === 'ADMIN' || (ids && !ids.has(u.id)) || u.role === p.role) return;
        u.role = p.role; u.updatedAt = now().toISOString(); n++;
      });
      audit(me, 'Set role ' + p.role + ' for ' + n + ' user(s)');
      touch(); return { changed: n };
    };
    A.adminReport = (token, p) => { admin(token); return report(p || {}); };
    A.adminTrips = (token, p) => { admin(token); return { rows: tripLog(p || {}) }; };
    A.adminSaveLocations = (token, p) => {
      const me = admin(token);
      const coord = (v, lo, hi) => { if (v === '' || v == null) return null; const n = num(v, NaN); return n >= lo && n <= hi ? Math.round(n * 1e6) / 1e6 : NaN; };
      const list = (Array.isArray(p.locations) ? p.locations : []).map(l => ({ name: str(l.name, 80), km: Math.max(0, Math.min(500, num(l.km, 0))), lat: coord(l.lat, -90, 90), lng: coord(l.lng, -180, 180) })).filter(l => l.name);
      list.forEach(l => {
        if (Number.isNaN(l.lat) || Number.isNaN(l.lng)) fail('Invalid GPS coordinates for ' + l.name + '.');
        if ((l.lat == null) !== (l.lng == null)) fail('Enter both latitude and longitude for ' + l.name + ' (or leave both blank).');
      });
      const names = new Set();
      list.forEach(l => { const k = l.name.toLowerCase(); if (names.has(k)) fail('Duplicate location: ' + l.name); names.add(k); });
      if (list.length < 2) fail('Keep at least two locations.');
      state.locations = list; audit(me, 'Updated location master (' + list.length + ')'); touch(); return {};
    };
    A.adminSaveSettings = (token, p) => {
      const me = admin(token);
      const s = state.settings;
      if (p.stationName != null) s.stationName = str(p.stationName, 60) || s.stationName;
      if (p.defaultPassword != null) {
        const dp = str(p.defaultPassword, 40);
        if (!/\{empno\}|\{mobile4\}|\{mobile\}/.test(dp)) fail('Default password rule must include {empno}, {mobile4} or {mobile}.');
        s.defaultPassword = dp;
      }
      if (p.co2PerKm != null) { const f = num(p.co2PerKm, NaN); if (isNaN(f) || f < 0 || f > 1) fail('Emission factor must be between 0 and 1 kg/km.'); s.co2PerKm = f; }
      if (p.maxAdvanceDays != null) { const d = int(p.maxAdvanceDays, 30); if (d < 1 || d > 90) fail('Advance booking window must be 1–90 days.'); s.maxAdvanceDays = d; }
      if (p.liveTracking != null) s.liveTracking = !!p.liveTracking;
      if (p.liveBeforeMin != null) { const v = int(p.liveBeforeMin, 15); if (v < 5 || v > 60) fail('Live sharing start must be 5–60 minutes before departure.'); s.liveBeforeMin = v; }
      if (p.liveMaxMin != null) { const v = int(p.liveMaxMin, 180); if (v < 30 || v > 360) fail('Live sharing must close 30–360 minutes after departure.'); s.liveMaxMin = v; }
      audit(me, 'Updated settings'); touch(); return { settings: Object.assign({}, s) };
    };
    A.adminAudit = (token) => { admin(token); return { audit: state.audit.slice(-200).reverse() }; };

    function handle(token, action, payload) {
      const fn = Object.prototype.hasOwnProperty.call(A, action) ? A[action] : null;
      if (!fn) fail('Unknown action: ' + action, 404);
      return fn(token, payload || {});
    }
    return {
      handle,
      isDirty: () => dirty, clearDirty: () => { dirty = false; },
      getState: () => state
    };
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtD(s) { const d = parseYmd(s); return pad(d.getDate()) + ' ' + MONTHS[d.getMonth()]; }

  /* ---------- demo data (browser demo mode / `node server.js --demo`) ---------- */
  function demoState(h) {
    const st = initialState(h, { adminPassword: 'demo1234', noForceChange: true });
    const t = ymd(h.now());
    const mk = (empno, name, designation, dept, mobile, gender, home, role, veh) => {
      const salt = h.salt();
      st.users.push({ id: 'U' + (++st.seq), empno, name, designation, dept, mobile, email: '', gender, home, role, vehicle: veh || null, isAdmin: false, active: true, salt, pwdHash: h.hash('demo1234', salt), mustChange: false, createdAt: h.now().toISOString() });
      return st.users[st.users.length - 1];
    };
    const L = n => DEFAULT_LOCATIONS.find(l => l.name.indexOf(n) >= 0).name;
    const GATE = L('Main Gate');
    const u = {
      a: mk('100101', 'R. Srinivasa Rao', 'Sr. Manager', 'BMD', '9848012345', 'M', L('Gajuwaka'), 'Provider', { regno: 'AP 31 AB 4521', model: 'Maruti Dzire', type: 'Sedan', seats: 3 }),
      b: mk('100102', 'K. Lakshmi Prasanna', 'Dy. Manager', 'C&I', '9848023456', 'F', L('Gajuwaka'), 'Requester'),
      c: mk('100103', 'M. Venkatesh', 'Manager', 'TMD', '9848034567', 'M', L('MVP Colony'), 'Both', { regno: 'AP 39 CK 7788', model: 'Hyundai Creta', type: 'SUV', seats: 4 }),
      d: mk('100104', 'S. Anitha', 'Engineer', 'EMD', '9848045678', 'F', L('Kurmannapalem'), 'Provider', { regno: 'AP 31 DH 1209', model: 'Tata Nexon', type: 'SUV', seats: 3 }),
      e: mk('100105', 'P. Ramesh Babu', 'AGM', 'Operation', '9848056789', 'M', L('NAD Junction'), 'Requester'),
      f: mk('100106', 'D. Kavya', 'Executive', 'Finance', '9848067890', 'F', L('MVP Colony'), 'Requester'),
      g: mk('100107', 'B. Suresh Kumar', 'Sr. Engineer', 'AHD', '9848078901', 'M', L('Anakapalli'), 'Provider', { regno: 'AP 35 BQ 3344', model: 'Mahindra XUV300', type: 'SUV', seats: 4 }),
      hh: mk('100108', 'T. Harish', 'Engineer', 'Civil Maintenance', '9848089012', 'M', L('Anakapalli'), 'Requester'),
      i: mk('100109', 'N. Madhavi', 'Manager', 'HR', '9848090123', 'F', L('Madhurawada'), 'Both', { regno: 'AP 39 EF 5566', model: 'Honda City', type: 'Sedan', seats: 3 }),
      j: mk('100110', 'G. Naveen', 'Dy. Manager', 'FQA', '9848001234', 'M', L('Pendurthi'), 'Requester'),
      k: mk('100111', 'Ch. Ravi Teja', 'Engineer', 'MM', '9848011122', 'M', L('Township'), 'Requester'),
      l: mk('100112', 'A. Sowmya', 'Sr. Executive', 'Planning & Systems', '9848022233', 'F', L('Kurmannapalem'), 'Requester')
    };
    const kmOf = (a, b) => Math.round(Math.abs(DEFAULT_LOCATIONS.find(x => x.name === a).km - DEFAULT_LOCATIONS.find(x => x.name === b).km));
    const ride = (pu, from, to, date, time, shift, seats, extra) => {
      const r = Object.assign({ id: 'R' + (++st.seq), providerId: pu.id, from, to, date, time, shift, seats, via: '', km: kmOf(from, to), womenOnly: false, autoAccept: false, purpose: 'Daily commute', notes: '', status: 'Open', seriesId: '', createdAt: h.now().toISOString() }, extra || {});
      st.rides.push(r); return r;
    };
    const book = (r, ru, seats, status) => st.bookings.push({ id: 'B' + (++st.seq), rideId: r.id, riderId: ru.id, seats, pickup: r.from, note: '', status, createdAt: h.now().toISOString() });
    // history: last 20 days
    for (let k = -20; k <= -1; k++) {
      const d = addDays(t, k); if (parseYmd(d).getDay() === 0) continue;
      const r1 = ride(u.a, L('Gajuwaka'), GATE, d, '07:45', 'General', 3); book(r1, u.b, 1, 'Accepted'); if (k % 2) book(r1, u.k, 1, 'Accepted');
      const r2 = ride(u.c, L('MVP Colony'), GATE, d, '07:10', 'General', 4); book(r2, u.f, 1, 'Accepted'); book(r2, u.e, 1, 'Accepted'); if (k % 3 === 0) book(r2, u.j, 1, 'Accepted');
      const r3 = ride(u.d, L('Kurmannapalem'), GATE, d, '07:50', 'General', 3, { womenOnly: true }); book(r3, u.l, 1, 'Accepted');
      const r4 = ride(u.g, L('Anakapalli'), GATE, d, '05:20', 'A', 4); book(r4, u.hh, 1, 'Accepted');
      if (k % 4 === 0) { const r5 = ride(u.i, L('Madhurawada'), GATE, d, '07:00', 'General', 3); book(r5, u.f, 1, 'Accepted'); }
    }
    // upcoming: today + next 6 days (Mon–Sat)
    for (let k = 0; k <= 6; k++) {
      const d = addDays(t, k); if (parseYmd(d).getDay() === 0) continue;
      const s1 = 'S9001', s2 = 'S9002';
      const r1 = ride(u.a, L('Gajuwaka'), GATE, d, '07:45', 'General', 3, { seriesId: s1, via: 'Kurmannapalem, Aganampudi' });
      ride(u.a, GATE, L('Gajuwaka'), d, '17:45', 'General', 3, { seriesId: s2 });
      const r2 = ride(u.c, L('MVP Colony'), GATE, d, '07:10', 'General', 4, { via: 'NAD, Gajuwaka' });
      ride(u.d, L('Kurmannapalem'), GATE, d, '07:50', 'General', 3, { womenOnly: true, autoAccept: true });
      const r4 = ride(u.g, L('Anakapalli'), GATE, d, '05:20', 'A', 4, { autoAccept: true });
      if (k === 0) { book(r1, u.b, 1, 'Accepted'); book(r2, u.f, 1, 'Accepted'); }
      if (k === 1) { book(r4, u.hh, 1, 'Pending'); book(r1, u.k, 1, 'Pending'); book(r2, u.e, 1, 'Accepted'); }
    }
    const t1 = addDays(t, 1), t2 = addDays(t, 2);
    const rq = (ru, from, to, date, time, extra) => { const q = Object.assign({ id: 'Q' + (++st.seq), riderId: ru.id, from, to, date, time, flex: 15, seats: 1, purpose: 'Daily commute', notes: '', womenOnly: false, km: kmOf(from, to), status: 'Open', providerId: '', createdAt: h.now().toISOString() }, extra || {}); st.requests.push(q); return q; };
    rq(u.j, L('Pendurthi'), GATE, t1, '07:30', { notes: 'Can walk to Pendurthi junction' });
    rq(u.e, L('NAD Junction'), GATE, t2, '08:00', { purpose: 'Official', notes: 'Review meeting at 09:30' });
    rq(u.f, GATE, L('Railway Station'), t2, '18:15', { purpose: 'Personal', notes: 'Train at 20:00' });
    rq(u.k, L('Township'), L('Airport'), t1, '16:30', { purpose: 'Official', status: 'Offered', providerId: u.i.id, offerNote: 'Going to airport side anyway' });
    rq(u.b, GATE, L('Kurmannapalem'), t1, '17:40', { womenOnly: true, status: 'Confirmed', providerId: u.d.id });
    st.notifs.push({ id: 'N' + (++st.seq), u: u.a.id, t: 'Ch. Ravi Teja (MM) requests 1 seat(s) on your ride Gajuwaka → Main Gate, ' + fmtD(t1) + ' 07:45.', at: h.now().toISOString(), r: false, link: 'trips' });
    st.notifs.push({ id: 'N' + (++st.seq), u: u.k.id, t: 'N. Madhavi (HR) offered you a lift for NTPC Township → Visakhapatnam Airport, ' + fmtD(t1) + ' 16:30. Please confirm.', at: h.now().toISOString(), r: false, link: 'trips' });
    st.notifs.push({ id: 'N' + (++st.seq), u: u.b.id, t: 'S. Anitha confirmed your lift offer.', at: h.now().toISOString(), r: true, link: 'trips' });
    ensureDemoLive(st, h);
    return st;
  }

  /* Demo only: make sure a trip is in its live window so the live view can be tried any time */
  function ensureDemoLive(st, h) {
    const n = h.now(), drv = st.users.find(u => u.empno === '100101');
    const p1 = st.users.find(u => u.empno === '100102'), p2 = st.users.find(u => u.empno === '100112');
    if (!drv || !p1 || !p2) return false;
    const before = (st.settings && st.settings.liveBeforeMin) || 15;
    const dep = r => { const x = parseYmd(r.date); x.setHours(+r.time.slice(0, 2), +r.time.slice(3), 0, 0); return x.getTime(); };
    const has = st.rides.some(r => r.demoLive && r.status === 'Open' && !r.liveEndedAt && n.getTime() >= dep(r) - (before - 1) * 60000 && n.getTime() <= dep(r) + 60 * 60000);
    if (has) return false;
    const d = new Date(n.getTime() + 10 * 60000);
    const L = x => DEFAULT_LOCATIONS.find(l => l.name.indexOf(x) >= 0).name;
    const r = { id: 'R' + (++st.seq), providerId: drv.id, from: L('Gajuwaka'), to: L('Main Gate'), date: ymd(d), time: hm(d), shift: 'General', seats: 3, via: 'Kurmannapalem, Aganampudi', km: 24, womenOnly: false, autoAccept: false, purpose: 'Daily commute', notes: '', status: 'Open', seriesId: '', demoLive: true, createdAt: n.toISOString() };
    st.rides.push(r);
    st.bookings.push({ id: 'B' + (++st.seq), rideId: r.id, riderId: p1.id, seats: 1, pickup: L('Gajuwaka'), note: '', status: 'Accepted', createdAt: n.toISOString() });
    st.bookings.push({ id: 'B' + (++st.seq), rideId: r.id, riderId: p2.id, seats: 1, pickup: L('Kurmannapalem'), note: 'Will wait at the bus stop', status: 'Accepted', createdAt: n.toISOString() });
    return true;
  }

  return {
    VERSION, ROLES, SHIFTS, PURPOSES, DEFAULT_LOCATIONS, DEFAULT_SETTINGS, TEMPLATE_HEADERS, HEADER_MAP,
    AppError, create, initialState, demoState, ensureDemoLive,
    empKey, normEmp, normMobile, validMobile, normRole, normGender, normRegNo,
    mapHeaders, rowsToRecords, validateUserRecord,
    util: { ymd, hm, addDays, parseYmd, isYmd, isHm, fmtD, pad }
  };
});
