// converting the flat objects to nested objects
export function undot(flat) {
  const out = {};
  for (const [k, v] of Object.entries(flat)) {
    if (!k) continue;
    const parts = k
      .split(".")
      .map((s) => s.trim())
      .filter(Boolean);
    let cur = out;
    for (let i = 0; i < parts.length; i++) {
      const last = i === parts.length - 1;
      const key = parts[i];
      if (last) {
        cur[key] = v;
      } else {
        if (typeof cur[key] !== "object" || cur[key] === null) cur[key] = {};
        cur = cur[key];
      }
    }
  }
  return out;
}
