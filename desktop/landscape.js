// A two-ink valley print. Stipple density supplies the intermediate tones.
export function landscape(canvas, night) {
  const ctx = canvas.getContext("2d");
  const { abs, sin, cos, round, sqrt, max } = Math;
  const paper = night ? "#232f41" : "#f3ecdc";
  const ink = night ? "#111927" : "#1c2022";
  const light = night ? "#ebe0bd" : paper;
  const red = night ? "#ff8c70" : "#c83521";
  const distance = night ? "#415069" : "#a8a597";
  const middle = night ? "#303e54" : "#696b62";
  const rim = night ? "#8f999f" : "#555851";
  let seed = 113;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  function dot(x, y, color, w = 1, h = 1) {
    ctx.fillStyle = color;
    ctx.fillRect(round(x), round(y), round(w), round(h));
  }
  function line(x, y, a, b, color) {
    const n = max(1, abs(a - x), abs(b - y));
    for (let i = 0; i <= n; i++) dot(x + (a - x) * i / n, y + (b - y) * i / n, color);
  }
  function pine(x, y, h, color, edge) {
    dot(x, y - h, color, max(1, h / 46), h);
    for (let i = 3; i < h * .94; i++) {
      const w = i * (.075 + .09 * rand() + (i % 7) * .007);
      for (const sign of [-1, 1]) {
        const d = w * (.7 + rand() * .55);
        line(x, y - h + i - 2, x + sign * d, y - h + i + d * .45, color);
        if (rand() > .58) dot(x + sign * d, y - h + i + d * .45, edge, 1, 2);
      }
    }
  }
  dot(0, 0, paper, 800, 160);
  if (night) for (let i = 0; i < 215; i++) {
    const x = rand() * 800, y = rand() * 85;
    dot(x, y, light);
    if (i % 19 === 0) { dot(x - 1, y, light, 3); dot(x, y - 2, light, 1, 5); }
  }
  const aspect = canvas.clientHeight * 5 / canvas.clientWidth;
  for (let y = -29; y <= 29; y++) {
    const dx = round(aspect * sqrt(29 ** 2 - y ** 2));
    dot(373 - dx, 48 + y, night ? light : red, 2 * dx + 1);
  }
  for (let i = 0; i < 85; i++) {
    const x = rand() * 800, y = 16 + rand() * 60;
    const c = rand() > .6 ? distance : paper;
    for (let k = 0; k < 5; k++) dot(x + rand() * 44, y + rand() * 3, c, rand() * 45);
  }
  // Five ridges recede towards the gap under the bridge.
  for (let row = 0; row < 5; row++) {
    let walk = 0;
    const color = [distance, distance, middle, middle, ink][row];
    for (let x = 0; x < 800; x++) {
      walk = walk * .94 + (rand() - .5) * 4;
      const d = abs(x - 385);
      const y = 82 + row * 10 - d * (.08 + row * .013) + walk
        + (sin(x / 32 + row * 2.2) + cos(x / 18 + row)) * (row < 2 ? 10 : 6);
      if (row === 4 && d < 145) continue;
      dot(x, y, color, 1, 150 - y);
      for (let k = 0; k < 16; k++) {
        const v = rand() * rand() * 25;
        if (row < 2 || rand() < .33) dot(x + v * .55, y + v, row < 2 ? paper : distance);
      }
      if (row > 1 && rand() < .32) pine(x, y + 3, 5 + rand() * (3 + row * 2), color, color);
    }
  }
  for (let y = 111; y < 159; y++) {
    const w = (y - 108) * 2.35, x = 383 + 10 * sin(y * .36);
    dot(x - w, y, night ? distance : light, w * 2);
    for (let i = 0; i < 9; i++) dot(x + (rand() * 2 - 1) * w, y, rand() < .35 ? middle : ink, rand() * 13);
    dot(370 + rand() * 12 - (y - 110) * .33, y, night ? light : red, rand() * (y - 105) * .45);
  }
  // Stone viaduct, with individual cut stones around the three arches.
  for (let x = 240; x <= 513; x++) {
    const d = abs(x - 377);
    const arch = d < 44 ? (x - 377) / 38 : (d - 83) / 29;
    const y = 158 - 61 * sqrt(max(0, 1 - arch ** 2)) + (d > 44 ? 4 : 0);
    dot(x, 87, ink, 1, y - 87);
    if (x % 6 < 4) dot(x, 85, ink, 1, 3);
    if (x % 4 === 0) dot(x, 90, middle, 3);
    if (y < 145 && x % 3) dot(x, y - 4, rim, 1, 3);
    for (let i = 0; i < (y - 92) * .16; i++) dot(x, 92 + rand() * (y - 92), rim, rand() * 3);
  }
  function tower(x, y, w, h, flag) {
    dot(x - w / 2, y, ink, w, h);
    dot(x - w / 2 - 2, y, ink, w + 4, 3);
    for (let i = 0; i < w * 1.45; i++) {
      const a = i * .45;
      dot(x - a, y - w * 1.45 + i, ink, a * 2 + 1);
      if (rand() < .72) dot(x - a, y - w * 1.45 + i, rim, 1);
    }
    for (let j = 0; j < w * h / 9; j++) dot(x - w / 2 + rand() * w * .48, y + rand() * h, rim, 2);
    for (let j = 7; j < h; j += 9) for (let k = -1; k <= 1; k++) {
      if (rand() < .75) dot(x + k * w / 4, y + j, night || rand() < .35 ? red : light, 1, 3);
    }
    if (!flag) return;
    const top = y - w * 1.45 - 11;
    dot(x, top, ink, 1, 13);
    for (let i = 1; i < 22; i++) dot(x + i, top + sin(i / 3), red, 1, 6 - i / 4);
  }
  tower(487, 66, 11, 34, false);
  tower(514, 51, 15, 52, false);
  tower(541, 41, 18, 68, true);
  tower(570, 56, 12, 42, true);
  tower(525, 66, 13, 35, false);
  tower(554, 63, 10, 47, false);
  tower(588, 74, 9, 32, false);
  for (let x = 475; x < 605; x++) {
    const y = 84 + 2 * cos(x / 12) + rand() * 2;
    dot(x, y, ink, 1, 38);
    if (x % 6 < 4) dot(x, y - 4, ink, 1, 5);
  }
  // Dark banks and broken edges picked out against the sky.
  for (const side of [-1, 1]) {
    for (let i = 0; i <= 350; i++) {
      const x = 381 + side * (i + 60);
      const y = max(76 + 10 * sin(x / 44) + 4 * cos(x / 12), 150 - i * .78) + rand() * 3;
      dot(x, y, ink, 1, 163 - y);
      if (rand() < .38 && (x < 302 || x > 590 || i < 53)) pine(x, y + 6, 6 + rand() * 25, ink, rim);
      for (let j = 0; j < 17; j++) dot(x + rand() * 6, y + rand() ** 2 * 37, rand() < .7 ? rim : middle);
    }
    for (let i = 0; i < 80; i++) {
      const x = 400 + side * (225 + rand() * 192);
      pine(x, 118 + rand() * 28, 37 + rand() * 78, ink, rim);
    }
  }
  for (const [x, y] of [[309, 28], [319, 24], [328, 31], [300, 35], [288, 33], [420, 50]]) {
    line(x - 4, y - 2, x, y, ink); line(x, y, x + 3, y - 3, ink);
  }
  // A traveller pauses against the sun.
  ctx.save();
  ctx.translate(-21, 0);
  dot(371, 76, ink, 4, 10); dot(378, 71, ink, 1, 17); dot(377, 70, red, 3, 2);
  for (let j = 0; j < 12; j++) dot(372 - j * .55, 71 + j, red, 3 + j * .62);
  dot(375, 74, ink, 1, 3); dot(374, 78, ink, 5);
  ctx.restore();
  for (let x = 0; x < 800; x++) {
    const edge = 135 + sin(x / 23) * 4 + 8 * sin(x / 58);
    for (let y = 116; y < 160; y++) {
      if (y > 155 || rand() * 21 < y - edge + 9) dot(x, y, paper);
    }
  }
}
