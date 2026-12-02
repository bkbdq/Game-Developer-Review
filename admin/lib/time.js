/**
 * 统一时间显示：数据库里存的是 UTC ISO 字符串，界面一律按北京时间（UTC+8）显示。
 * 中国不实行夏令时，固定偏移即可。
 */
const OFFSET = 8 * 60 * 60 * 1000;
const pad = value => String(value).padStart(2, '0');

function beijingParts(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const shifted = new Date(date.getTime() + OFFSET);
  return [
    shifted.getUTCFullYear(),
    pad(shifted.getUTCMonth() + 1),
    pad(shifted.getUTCDate()),
    pad(shifted.getUTCHours()),
    pad(shifted.getUTCMinutes()),
    pad(shifted.getUTCSeconds()),
  ];
}

/** YYYY-MM-DD（北京时间） */
export function beijingDate(value) {
  const parts = beijingParts(value);
  return parts ? `${parts[0]}-${parts[1]}-${parts[2]}` : '';
}

/** YYYY-MM-DD HH:mm（北京时间） */
export function beijingMinute(value) {
  const parts = beijingParts(value);
  return parts ? `${parts[0]}-${parts[1]}-${parts[2]} ${parts[3]}:${parts[4]}` : '';
}

/** YYYY-MM-DD HH:mm:ss（北京时间） */
export function beijingDateTime(value) {
  const parts = beijingParts(value);
  return parts ? `${parts[0]}-${parts[1]}-${parts[2]} ${parts[3]}:${parts[4]}:${parts[5]}` : '';
}
