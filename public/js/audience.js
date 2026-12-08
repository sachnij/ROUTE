// Shared by the browser and the server. Turns buyer records into anonymous counts.
// Nothing here keeps names, emails or phone numbers.

export const AGE_BANDS = ['Under 18', '18 to 20', '21 to 24', '25 to 29', '30 to 34', '35 to 44', '45 and over'];
export const GENDER_BUCKETS = ['Women', 'Men', 'Self described', 'Prefer not to say', 'Not asked'];

export function genderBucket(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (!v) return 'Not asked';
  if (['f', 'female', 'woman', 'women', 'w'].includes(v)) return 'Women';
  if (['m', 'male', 'man', 'men'].includes(v)) return 'Men';
  if (['o', 'prefer not to say', 'prefer_not_to_say', 'rather not say', 'not specified'].includes(v)) return 'Prefer not to say';
  if (['c', 'custom', 'other', 'non-binary', 'non binary', 'nonbinary', 'self describe', 'self described'].includes(v)) return 'Self described';
  return 'Self described';
}

// Accepts an age number or a date of birth (YYYY-MM-DD, DD/MM/YYYY). eventDate is YYYY-MM-DD.
export function ageFrom(value, eventDate) {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value).trim();
  if (/^\d{1,3}$/.test(s)) { const n = Number(s); return n > 0 && n < 120 ? n : null; }
  let y, m, d;
  let match = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) { [, y, m, d] = match.map(Number); }
  else if ((match = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) { d = Number(match[1]); m = Number(match[2]); y = Number(match[3]); }
  else return null;
  const ref = eventDate ? new Date(eventDate + 'T00:00:00Z') : new Date();
  let age = ref.getUTCFullYear() - y;
  const before = ref.getUTCMonth() + 1 < m || (ref.getUTCMonth() + 1 === m && ref.getUTCDate() < d);
  if (before) age -= 1;
  return age >= 0 && age < 120 ? age : null;
}

export function ageBand(age) {
  if (age === null || age === undefined) return null;
  if (age < 18) return 'Under 18';
  if (age <= 20) return '18 to 20';
  if (age <= 24) return '21 to 24';
  if (age <= 29) return '25 to 29';
  if (age <= 34) return '30 to 34';
  if (age <= 44) return '35 to 44';
  return '45 and over';
}

// UK postcode area: "SE10 0DX" -> "SE10". Anything else is ignored.
export function postcodeDistrict(value) {
  const s = String(value ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  const m = s.match(/^([A-Z]{1,2}\d[A-Z\d]?)(\s*\d[A-Z]{2})?$/);
  return m ? m[1] : null;
}

// people: [{ gender, dob, age, postcode, quantity }]
export function aggregate(people, eventDate) {
  const out = { tickets: 0, gender: {}, age: {}, area: {} };
  const add = (dim, key, n) => { if (key) out[dim][key] = (out[dim][key] || 0) + n; };
  for (const p of people) {
    const n = Math.max(1, Number(p.quantity) || 1);
    out.tickets += n;
    add('gender', genderBucket(p.gender), n);
    add('age', ageBand(ageFrom(p.age ?? p.dob, eventDate)), n);
    add('area', postcodeDistrict(p.postcode), n);
  }
  return out;
}

// --- CSV ---------------------------------------------------------------

export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

const COLUMN_HINTS = {
  gender: ['gender', 'sex'],
  dob: ['date of birth', 'dob', 'birthday', 'birth date', 'date_of_birth', 'birthdate'],
  age: ['age'],
  postcode: ['postcode', 'post code', 'postal code', 'zip', 'postal_code'],
  quantity: ['quantity', 'qty', 'tickets', 'number of tickets', 'ticket quantity'],
  price: ['price', 'total', 'amount', 'paid', 'face value', 'gross'],
};

export function detectColumns(header) {
  const norm = header.map((h) => String(h).trim().toLowerCase().replace(/[_]+/g, ' '));
  const found = {};
  for (const [key, hints] of Object.entries(COLUMN_HINTS)) {
    let idx = norm.findIndex((h) => hints.includes(h));
    if (idx < 0) idx = norm.findIndex((h) => hints.some((x) => h.includes(x)));
    if (idx >= 0 && !Object.values(found).includes(idx)) found[key] = idx;
  }
  return found;
}

export function moneyToPence(value) {
  const s = String(value ?? '').replace(/[£$€,\s]/g, '');
  if (!s || isNaN(Number(s))) return 0;
  return Math.round(Number(s) * 100);
}

// Reads a ticketing export and returns only anonymous totals.
export function summariseCsv(text, eventDate) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { error: 'This file has no rows to read.' };
  const cols = detectColumns(rows[0]);
  const people = [];
  let gross = 0;
  for (const r of rows.slice(1)) {
    const qty = cols.quantity !== undefined ? Number(r[cols.quantity]) || 1 : 1;
    people.push({
      gender: cols.gender !== undefined ? r[cols.gender] : '',
      dob: cols.dob !== undefined ? r[cols.dob] : undefined,
      age: cols.age !== undefined ? r[cols.age] : undefined,
      postcode: cols.postcode !== undefined ? r[cols.postcode] : '',
      quantity: qty,
    });
    if (cols.price !== undefined) gross += moneyToPence(r[cols.price]);
  }
  const agg = aggregate(people, eventDate);
  return { columns: Object.keys(cols), rows: rows.length - 1, gross_pence: gross, ...agg };
}
