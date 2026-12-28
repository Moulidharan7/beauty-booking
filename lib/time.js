// Date/time helpers. All dates are IST calendar dates 'YYYY-MM-DD'; times are minutes from midnight. Owner: lead.
const { DAYS } = require('./config');

const hm = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const fmt = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
// Rejects impossible dates like 2027-02-30 (Date.parse would roll them over to March).
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'))
  && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const isTime = (s) => /^\d{2}:\d{2}$/.test(s) && hm(s) < 24 * 60;

function nowIST() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const g = (t) => parts.find((p) => p.type === t).value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, minutes: Number(g('hour')) * 60 + Number(g('minute')) };
}
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const dayKey = (date) => DAYS[new Date(date + 'T00:00:00Z').getUTCDay()];

module.exports = { hm, fmt, isDate, isTime, nowIST, addDays, dayKey };
