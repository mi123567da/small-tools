const icons = {
  network:'<path d="M6 7l10 9M6 17l10-9"/><circle cx="5" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="5" cy="18" r="3"/><circle cx="18" cy="18" r="3"/>',
  pen:'<path d="M14 5l5 5M3 21l5-1 13-13-5-5L3 15zM13 21h8"/>',
  upload:'<path d="M12 15V3m-5 5l5-5 5 5M4 14v5a1 1 0 001 1h14a1 1 0 001-1v-5"/>',
  download:'<path d="M12 3v12m-5-5l5 5 5-5M4 14v5a1 1 0 001 1h14a1 1 0 001-1v-5"/>',
  help:'<circle cx="12" cy="12" r="9.5"/><path d="M9.3 9a2.8 2.8 0 115.1 1.6c-1 1.5-2.4 1.3-2.4 3.2M12 17h.01"/>',
  down:'<path d="M6 9l6 6 6-6"/>',
  map:'<path d="M2 6l7-3 6 3 7-3v15l-7 3-6-3-7 3zM9 3v15m6-12v15"/>',
  pointer:'<path d="M4 3l16 9-7 1-3 7z" fill="currentColor" stroke-width="1.3"/>',
  point:'<circle cx="12" cy="12" r="9"/><path d="M8 12h8m-4-4v8"/>',
  link:'<circle cx="5" cy="18" r="3"/><circle cx="19" cy="6" r="3"/><path d="M7.5 16L16.5 8"/>',
  trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  undo:'<path d="M9 4L3 10l6 6M3 10h11a6 6 0 016 6v3"/>',
  redo:'<path d="M15 4l6 6-6 6m6-6H10a6 6 0 00-6 6v3"/>',
  reset:'<path d="M3 4v6h6M4 10a8.5 8.5 0 118 10 8 8 0 01-7-4"/>',
  lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 118 0v3"/>',
  plus:'<path d="M5 12h14M12 5v14"/>',
  minus:'<path d="M5 12h14"/>',
  fit:'<path d="M3 9V4h5m8 0h5v5m0 6v5h-5M8 20H3v-5"/>',
  first:'<path d="M5 5v14M18 5L9 12l9 7z" fill="currentColor"/>',
  last:'<path d="M19 5v14M6 5l9 7-9 7z" fill="currentColor"/>',
  prev:'<path d="M15 5l-7 7 7 7" stroke-width="2.6"/>',
  next:'<path d="M9 5l7 7-7 7" stroke-width="2.6"/>',
  play:'<path d="M6 4l13 8-13 8z" fill="currentColor"/>',
  pause:'<path d="M7.5 5v14M16.5 5v14" stroke-width="4"/>',
  speed:'<path d="M3 18a10 10 0 1118 0M12 14l5-5"/><circle cx="12" cy="14" r="1.6"/>',
  swap:'<path d="M4 8h15l-4-4M20 16H5l4 4"/>',
  close:'<path d="M6 6l12 12M6 18L18 6"/>',
  lamp:'<path d="M9 17c0-4-4-4-4-9a7 7 0 0114 0c0 5-4 5-4 9zM10 21h4"/>',
  table:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M10 10v10"/>',
  route:'<circle cx="5" cy="18" r="3"/><circle cx="19" cy="6" r="3"/><path d="M8 18h10a3 3 0 000-6H6a3 3 0 010-6h10"/>',
  book:'<path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14"/>',
  arrow:'<path d="M4 12h15m-6-6l6 6-6 6"/>',
  check:'<path d="M4 13l5 5L20 6"/>',
  layers:'<path d="M12 2l10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5"/>',
  flag:'<path d="M5 21V3q4-2 8 0t8 0v10q-4 2-8 0t-8 0"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 7h.01M12 11v6"/>'
};
function icon(id,size=18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" class="icon" aria-hidden="true">${icons[id]}</svg>`;
}

// Each landscape is drawn in graph coordinates. The overdraw covers wide viewports.
function landscape(skin) {
  const field = (fill) => `<rect x="-1200" y="-1200" width="3360" height="2960" fill="${fill}"/>`;
  const path = (d,cls,w=0) => `<path d="${d}" class="${cls}" ${w?`stroke-width="${w}" fill="none"`:''}/>`;
  const grove = (x,y,s=1) => `<use href="#grove" transform="translate(${x},${y}) scale(${s})"/>`;
  const parkland = d => path(d,'parkland');
  function river(d,w) {
    return path(d,'shore',w+10)+path(d,'waterline',w)
       +path(d,'stream',1.9);
  }
  function contours(x,y,angle,sw,sh,n) {
    let s = `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${sw} ${sh})" class="contour" fill="none">`;
    for(let i=1;i<=n;i++) {
      const k=i*0.21;
      s+=`<path transform="scale(${k})" vector-effect="non-scaling-stroke" d="M-118 -14C-97 -89 -48 -60 -12 -74C56 -99 137 -55 117 10C100 58 74 47 39 64C-11 87 -65 82 -81 53C-88 36 -128 27 -118 -14Z"/>`;
    }
    return s+'</g>';
  }
  const walkways = (...paths) => `<g class="walks">${paths.map(d=>path(d,'walk',8)).join('')}</g>`;
  let scenery = `<defs>
    <pattern id="grid" width="23" height="23" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r="1.16" class="dot"/></pattern>
    <pattern id="waves" width="96" height="56" patternUnits="userSpaceOnUse"><path d="M15 20q6 4 12 0t12 0M60 46q6 4 12 0t12 0" stroke="white" stroke-width="2" fill="none" opacity=".65"/></pattern>
    <g id="tree"><path d="M0-22l-10 16h4l-7 10h26L6-6h4z"/><path d="M0 1v7" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></g>
    <g id="grove" class="grove"><use href="#tree" transform="translate(-14 10) scale(.72)"/><use href="#tree" transform="translate(11 -4) scale(1.05)"/><use href="#tree" transform="translate(27 10) scale(.60)"/></g>
  </defs>`;
  scenery+=field('var(--paper)');
  if (skin==='park') {
    scenery+=parkland('M-80 10Q48-56 194 0C240 50 177 112 98 118S-41 235 -80 191Z')
      +parkland('M574 578C540 506 631 473 715 472S790 396 859 397Q949 377 1030 330V653Z')
      +parkland('M869-120C675-10 795 118 905 106S1041 170 1099 103V-105Z')
      +parkland('M-123 504C28 441 96 407 142 450S205 525 296 534L324 680H-105Z')
      +contours(28,3,-24,1.04,.82,9)+contours(951,539,-35,1.43,1.23,10)
      +walkways('M-300 302Q-50 369 199 201T523 -100','M-130 509Q94 349 270 431T576 325Q629 195 1078 362',
        'M716 -60Q702 126 770 170T1014 156','M600 -70Q444 119 565 236T488 628')
      +river('M462-200C537-66 341 21 387 126S605 244 509 353S328 444 381 741',54)
      +grove(90,72,1.09)+grove(178,29,.65)+grove(878,66,.9)+grove(827,460,1.15)+grove(902,422,.72)+grove(115,460,.77);
  } else if(skin==='isles') {
    scenery+=field('var(--water)')+field('url(#waves)');
    const island = d=>path(d,'island');
    scenery+=island('M-116-80C22 34 153 -56 296-1S441 99 518 142S590 325 479 367S386 512 225 491S87 374 -33 408Q-78 421-116 507Z')
      +island('M648-110C707 26 560 84 622 208S552 306 556 424S793 580 1034 496V-131Z')
      +island('M413 500q82-82 96 24t-96-24Z')
      +parkland('M137 237Q91 81 211 82T342 215Q188 317 137 237Z')
      +parkland('M764 122Q833 4 1020 136V264Q820 263 764 122Z')
      +contours(203,140,-26,.73,.85,6)+contours(908,93,15,.79,.72,7)
      +grove(180,134)+grove(375,329,.7)+grove(823,119)+grove(737,437,.88);
  } else if (skin==='ridge') {
    scenery+=parkland('M-89-116H1075V92C808 130 755 236 641 160S243 140 181 190S-39 200 -89 200Z')
      +parkland('M-104 434Q188 292 326 433T724 393L1190 211V840H-120Z')
      +contours(82,25,-8,1.28,1.04,11)+contours(801,46,-23,1.14,1.08,10)
      +contours(201,583,-27,1.5,1.5,10)+contours(905,479,-35,1.2,1.08,10)
      +river('M-97 419Q210 241 320 271T659 306T1034 155',28)
      +grove(76,108)+grove(203,63,.68)+grove(728,83)+grove(830,139,.63)
      +grove(108,418,.8)+grove(732,399,.8)+grove(788,468,1.12);
  }
  return scenery + field('url(#grid)');
}

