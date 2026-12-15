export function fmtLat(lat: number): string {
  return `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'}`;
}

export function fmtLon(lon: number): string {
  return `${Math.abs(lon).toFixed(1)}°${lon >= 0 ? 'E' : 'W'}`;
}

export function fmtElevation(e: number): string {
  if (e < 0) return `水深 ${Math.round(-e).toLocaleString()} m`;
  return `標高 ${Math.round(e).toLocaleString()} m`;
}

export function fmtPct(v: number, digits = 1): string {
  return `${(v * 100).toFixed(digits)}%`;
}

export function terrainClass(e: number): string {
  if (e < -4500) return '海溝・深海';
  if (e < -2000) return '深海平原';
  if (e < -200) return '大陸斜面';
  if (e < 0) return '大陸棚';
  if (e < 200) return '沿岸低地・平野';
  if (e < 500) return '丘陵';
  if (e < 1500) return '台地・山地';
  if (e < 3500) return '高山';
  return '大山脈・高峰';
}
