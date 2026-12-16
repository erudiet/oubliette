// A repeatable pen-and-ink landscape drawn in the player's own coordinate space.
export function citadel() {
  let seed = 164;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let art = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 700" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#161423"/><stop offset=".36" stop-color="#613338"/><stop offset=".7" stop-color="#df7853"/></linearGradient>
      <linearGradient id="moon" x2="0" y2="1"><stop stop-color="#ffdc90"/><stop offset=".8" stop-color="#ef6644"/></linearGradient>
      <filter id="grain"><feTurbulence baseFrequency=".7" numOctaves="3" stitchTiles="stitch"/></filter>
    </defs>
    <path d="M0 0H500V700H0Z" fill="url(#sky)"/>`;
  for (let i = 0; i < 200; i++)
    art += `<circle cx="${random() * 500}" cy="${random() * 340}" r="${random()}" fill="#f3c59c"/>`;
  art += `<g transform="translate(250 304)">
    <circle r="151" fill="url(#moon)"/>
    <g fill="none" stroke="#f8c083" opacity=".62"><circle r="166"/><circle r="171" stroke-dasharray="1 5"/><path d="M0-165v-112m-9 57h18m-14-23 5-10 5 10-5 10Z"/></g></g>`;
  for (let i = 0; i < 90; i++) {
    const x = random() * 500,
      y = 225 + random() * 260;
    art += `<path d="M${x} ${y}l${random() * 180} -6 -95 8Z" fill="#481e32" opacity=".23"/>`;
  }
  for (let i = 0; i < 13; i++) {
    const x = 313 + random() * 114,
      y = 185 + random() * 97;
    art += `<path transform="translate(${x} ${y}) rotate(${random() * 50 - 25}) scale(${random() + 0.5})" d="M-8-3Q-2-3 0 0Q2-3 7-3L0 2Z" fill="#231821"/>`;
  }
  function ridge(y: number, depth: number, color: string, trees = false) {
    let d = "M-10 700";
    let offset = 0;
    for (let x = -10; x <= 510; x += 3) {
      offset = offset * 0.92 + random() * 13 - 6.5;
      const top =
        y + depth * Math.abs(x - 250) + offset + Math.cos(x / 27) * 10;
      d += `L${x} ${top}`;
      if (trees && random() < 0.27) {
        const h = random() * 110 + 14;
        for (let j = 8; j >= 0; j--)
          d += `L${x - h * 0.013 * j} ${top - h + (j * h) / 8}l${h * 0.008 * j} 0`;
        for (let j = 1; j <= 8; j++)
          d += `L${x + h * 0.013 * j} ${top - h + (j * h) / 8}l-${h * 0.007 * j} 0`;
      }
    }
    art += `<path d="${d}L510 700Z" fill="${color}"/>`;
  }
  ridge(480, -0.52, "#8d4241");
  ridge(525, -0.48, "#592f38");
  for (const [x, y, w] of [
    [173, 322, 24],
    [326, 298, 21],
    [280, 257, 33],
    [215, 271, 23],
    [249, 202, 36],
    [305, 341, 24],
    [203, 350, 48],
    [140, 395, 17],
    [358, 390, 19],
  ]) {
    art += `<g transform="translate(${x} ${y})" fill="#211823"><path d="M0-25V0L${-0.66 * w} ${w * 2}h${w * 0.16}V480H${w * 0.5}V${w * 2}h${w * 0.16}L0-25"/><path d="M0-24l20 5-20 1Z"/>`;
    for (let j = 0; j < 9; j++)
      for (let k = -1; k <= 1; k++)
        if (random() < 0.57)
          art += `<path d="M${k * w * 0.24} ${w * 2 + 9 + j * 18}v7" stroke="#ffac59" stroke-width="2"/>`;
    art += "</g>";
  }
  ridge(406, 0.88, "#17151e");
  ridge(638, -0.62, "#231a23", true);
  ridge(718, -0.67, "#100f16", true);
  return (
    art +
    `<path d="M0 0H500V700H0Z" filter="url(#grain)" opacity=".15" style="mix-blend-mode:overlay"/>
  <path d="M18 18H482V682H18Z" stroke="#e1ae76" opacity=".5" fill="none"/></svg>`
  );
}
