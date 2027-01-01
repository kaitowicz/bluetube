/* Generatory plików modów (JSON/CSS) z palety. */

const rgb = (hex) => {
  const h = hex.replace('#', '');
  const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16)];
};
const rgba = (hex, a) => `rgba(${rgb(hex).join(', ')}, ${a})`;

const themeJson = (id, name, p, radius) => {
  const c = {
    bg: p.bg2, 'bg-2': p.bg1, 'bg-3': p.bg2, 'bg-4': p.bg2,
    surface: p.surface,
    panel: rgba(p.surface, 0.55), 'panel-2': rgba(p.surface, 0.7),
    'panel-3': p.surface, inset: p.bg2, row: p.surface, thumb: p.surface,
    elevated: p.bg1, field: p.bg2,
    text: p.text, muted: p.muted, faint: p.muted,
    blue: p.accent, 'blue-2': p.hi, 'blue-deep': p.a2, 'blue-mid': p.a2,
    accent: p.accent, 'accent-hi': p.hi, accent2: p.a2,
    danger: '#ff5d7a', orange: '#f97316', success: '#34d399',
    'on-accent': p.onAccent,
  };
  if (p.light) {
    c.bg = p.bg1; c['bg-2'] = p.surface; c['bg-3'] = p.bg2; c['bg-4'] = p.bg2;
    c.panel = 'rgba(255,255,255,.62)'; c['panel-2'] = 'rgba(255,255,255,.8)';
    c['panel-3'] = p.surface; c.inset = p.bg2; c.row = p.surface; c.thumb = p.surface;
    c.elevated = p.surface; c.field = p.bg1; c.faint = rgba(p.text, 0.5);
  }
  return JSON.stringify({ id, name, colors: c, vars: { '--radius': `${radius}px` } }, null, 2) + '\n';
};

const bthemeJson = (id, name, p) => {
  const A = rgb(p.accent).join(',');
  const B = rgb(p.hi).join(',');
  const C = rgb(p.a2).join(',');
  const T = rgb(p.text).join(',');
  return JSON.stringify({
    id, name,
    blobs: [[A, 0.46, 0.1, 0.3], [C, 0.4, 0.07, 2.4], [B, 0.44, 0.055, 4.1], [A, 0.32, 0.13, 1.2], [C, 0.38, 0.085, 5.6]],
    dust: [B, A],
    stars: [T, B],
    viz: [A, B, C],
  }) + '\n';
};

const qthemeCss = (id, name, p, note) => {
  const r2 = Math.max(0, p.radius - 2);
  if (p.light) {
    return `/* name: ${name} */
/* motyw kolejki — ${note} */
.queue-panel {
  background: linear-gradient(180deg, ${p.surface}, ${p.bg2});
  border-left: 1px solid ${rgba(p.accent, 0.28)};
  color: ${p.text};
}
.queue-panel .queue-head,
.queue-panel .queue-list { width: 318px; }
.queue-head { border-bottom-color: ${rgba(p.accent, 0.22)}; padding: 18px 18px 13px; }
.queue-head h3 {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: .22em;
  text-transform: uppercase;
  color: ${p.accent};
}
.queue-list { counter-reset: qnum; padding: 11px; display: flex; flex-direction: column; gap: 7px; }
.queue-item {
  counter-increment: qnum;
  margin: 0;
  padding: 9px 11px;
  gap: 11px;
  border: 1px solid ${rgba(p.accent, 0.2)};
  border-radius: ${r2}px;
  background: rgba(255, 255, 255, .58);
  box-shadow: 0 4px 14px ${rgba(p.accent, 0.1)};
  transition: background .18s, border-color .18s, transform .18s, box-shadow .18s;
}
.queue-item:hover { background: ${rgba(p.accent, 0.14)}; border-color: ${rgba(p.accent, 0.42)}; transform: translateX(-2px); }
.queue-item.current {
  background: linear-gradient(90deg, ${rgba(p.accent, 0.22)}, rgba(255, 255, 255, .7));
  border-color: ${rgba(p.accent, 0.6)};
  box-shadow: 0 0 18px ${rgba(p.accent, 0.25)}, inset 0 0 0 1px ${rgba(p.accent, 0.25)};
}
.queue-item::before {
  content: counter(qnum, decimal-leading-zero);
  order: 0;
  flex: none;
  width: 26px;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: ${rgba(p.muted, 0.8)};
  text-align: right;
}
.queue-item.sel-mode::before { display: none; }
.queue-item.current::before { color: ${p.accent}; }
.queue-item .q-main { order: 1; }
.queue-item .q-check { order: 0; }
.queue-item .thumb { order: 2; }
.queue-item .q-remove { order: 3; }
.queue-item img {
  width: 46px;
  height: 46px;
  border-radius: ${Math.max(2, r2 - 2)}px;
  border: 1px solid ${rgba(p.accent, 0.3)};
  box-shadow: 0 4px 12px ${rgba(p.text, 0.18)};
}
.queue-item.current img { border-color: ${rgba(p.accent, 0.7)}; box-shadow: 0 0 14px ${rgba(p.accent, 0.35)}; }
.queue-item .q-title { font-size: 13px; color: ${p.text}; }
.queue-item .q-artist { font-size: 11px; color: ${p.muted}; }
.queue-item:hover .q-title, .queue-item.current .q-title { color: ${p.accent}; }
.queue-item.drop-before { box-shadow: 0 -2px 0 ${p.accent}; }
.queue-item.drop-after { box-shadow: 0 2px 0 ${p.accent}; }
.queue-item.selected { background: ${rgba(p.accent, 0.24)}; border-color: ${rgba(p.accent, 0.6)}; }
`;
  }
  return `/* name: ${name} */
/* motyw kolejki — ${note} */
.queue-panel {
  background: linear-gradient(180deg, ${p.bg2}, ${p.surface});
  border-left: 1px solid ${rgba(p.accent, 0.24)};
}
.queue-panel .queue-head,
.queue-panel .queue-list { width: 318px; }
.queue-head { border-bottom-color: ${rgba(p.accent, 0.2)}; padding: 18px 18px 13px; }
.queue-head h3 {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: .22em;
  text-transform: uppercase;
  color: ${p.hi};
  text-shadow: 0 0 14px ${rgba(p.accent, 0.55)};
}
.queue-list { counter-reset: qnum; padding: 11px; display: flex; flex-direction: column; gap: 7px; }
.queue-item {
  counter-increment: qnum;
  margin: 0;
  padding: 9px 11px;
  gap: 11px;
  border: 1px solid ${rgba(p.accent, 0.12)};
  border-radius: ${r2}px;
  background: ${rgba(p.surface, 0.45)};
  transition: background .18s, border-color .18s, transform .18s, box-shadow .18s;
}
.queue-item:hover { background: ${rgba(p.accent, 0.14)}; border-color: ${rgba(p.accent, 0.38)}; transform: translateX(-2px); }
.queue-item.current {
  background: linear-gradient(90deg, ${rgba(p.accent, 0.26)}, ${rgba(p.a2, 0.08)});
  border-color: ${rgba(p.accent, 0.6)};
  box-shadow: 0 0 20px ${rgba(p.accent, 0.2)}, inset 0 0 0 1px ${rgba(p.accent, 0.25)};
}
.queue-item::before {
  content: counter(qnum, decimal-leading-zero);
  order: 0;
  flex: none;
  width: 26px;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: ${rgba(p.muted, 0.7)};
  text-align: right;
}
.queue-item.sel-mode::before { display: none; }
.queue-item.current::before { color: ${p.hi}; text-shadow: 0 0 10px ${rgba(p.accent, 0.7)}; }
.queue-item .q-main { order: 1; }
.queue-item .q-check { order: 0; }
.queue-item .thumb { order: 2; }
.queue-item .q-remove { order: 3; }
.queue-item img {
  width: 46px;
  height: 46px;
  border-radius: ${Math.max(0, r2 - 3)}px;
  border: 1px solid ${rgba(p.accent, 0.28)};
  box-shadow: 0 4px 14px rgba(0, 0, 0, .4);
}
.queue-item.current img { border-color: ${rgba(p.hi, 0.6)}; box-shadow: 0 0 16px ${rgba(p.accent, 0.4)}; }
.queue-item .q-title { font-size: 13px; }
.queue-item .q-artist { font-size: 11px; color: ${p.muted}; }
.queue-item:hover .q-title { color: ${p.hi}; }
.queue-item.current .q-title { color: ${p.hi}; text-shadow: 0 0 12px ${rgba(p.accent, 0.6)}; }
.queue-item.drop-before { box-shadow: 0 -2px 0 ${p.accent}; }
.queue-item.drop-after { box-shadow: 0 2px 0 ${p.accent}; }
.queue-item.selected { background: ${rgba(p.accent, 0.22)}; border-color: ${rgba(p.accent, 0.58)}; }
`;
};

const pthemeCss = (id, name, p, note) => `/* name: ${name} */
/* motyw playera — ${note} */
.player {
  height: 122px;
  grid-template-columns: minmax(140px, .7fr) 2fr minmax(240px, 1.3fr);
  gap: 22px;
  padding: 0 30px;
  background:
    radial-gradient(120% 160% at 50% -40%, ${rgba(p.accent, 0.18)}, transparent 55%),
    linear-gradient(180deg, ${p.bg1}, ${p.bg2});
  border-top: 1px solid ${rgba(p.accent, 0.22)};
}
.player::before {
  background: linear-gradient(90deg, transparent, ${p.accent}, ${p.a2}, transparent);
  height: 2px;
  box-shadow: 0 0 14px ${rgba(p.accent, 0.55)};
}
.player-right { order: 1; }
.player-center { order: 2; }
.player-track { order: 3; justify-content: flex-end; }
.player-center .player-progress { order: -1; }
.player-progress { width: min(620px, 100%); gap: 12px; }
.player-progress span { font-size: 10px; letter-spacing: .06em; color: ${p.muted}; }
.progress { height: 8px; border-radius: ${Math.max(0, p.radius / 2)}px; background: ${rgba(p.accent, 0.14)}; }
.progress:hover { height: 9px; }
.progress-fill {
  border-radius: ${Math.max(0, p.radius / 2)}px;
  background: linear-gradient(90deg, ${p.accent}, ${p.hi});
  box-shadow: 0 0 14px ${rgba(p.accent, 0.65)};
}
.progress-fill::after { display: none; }
.progress::after { background: ${p.hi}; box-shadow: 0 0 12px ${rgba(p.hi, 0.9)}; }
.player-art {
  width: 68px;
  height: 68px;
  border-radius: ${p.id === 'pixel' ? '0px' : Math.min(50, p.radius + 4) + 'px'};
  border: 2px solid ${rgba(p.accent, 0.4)};
  box-shadow: 0 0 0 5px ${rgba(p.accent, 0.08)}, 0 10px 26px rgba(0, 0, 0, .5);
}
.is-playing .player-art {
  animation: none;
  box-shadow: 0 0 0 5px ${rgba(p.accent, 0.16)}, 0 0 34px ${rgba(p.accent, 0.55)}, 0 10px 26px rgba(0, 0, 0, .5);
}
.player-meta { text-align: right; }
.player-meta strong { font-size: 14px; color: ${p.text}; }
.player-meta small { color: ${p.muted}; }
.player-meta small.xf { color: ${p.hi}; text-shadow: 0 0 12px ${rgba(p.accent, 0.5)}; }
.icon-btn { border-radius: ${Math.max(0, p.radius / 2)}px; }
.icon-btn:hover { color: ${p.hi}; background: ${rgba(p.accent, 0.14)}; }
.icon-btn.active {
  color: ${p.hi};
  background: ${rgba(p.accent, 0.2)};
  box-shadow: 0 0 16px ${rgba(p.accent, 0.3)} inset;
}
.play-btn {
  width: 48px;
  height: 48px;
  border-radius: ${p.id === 'pixel' ? '2px' : Math.max(0, p.radius - 2) + 'px'};
  background: linear-gradient(135deg, ${p.accent}, ${p.a2});
  box-shadow: 0 10px 26px ${rgba(p.accent, 0.4)}, inset 0 1px 0 rgba(255, 255, 255, .3);
  animation: none;
}
.play-btn::after { display: none; }
.play-btn:hover { transform: scale(1.06) rotate(-2deg); }
.player input[type=range], .player-right input[type=range] { accent-color: ${p.accent}; }
`;

const wthemeCss = (id, name, p, note) => `/* name: ${name} */
/* motyw widgetu OBS — ${note} */
#card[data-theme="${id}"] {
  background:
    radial-gradient(80% 140% at 0% 0%, ${rgba(p.accent, 0.28)}, transparent 58%),
    radial-gradient(70% 130% at 100% 100%, ${rgba(p.a2, 0.2)}, transparent 58%),
    linear-gradient(160deg, ${p.bg1}, ${p.bg2});
  border-color: ${rgba(p.accent, 0.45)};
  border-radius: ${p.radius}px;
  box-shadow:
    0 18px 50px rgba(0, 0, 0, .6),
    0 0 34px ${rgba(p.accent, 0.18)},
    inset 0 1px 0 ${rgba(p.hi, 0.22)};
}
#card[data-theme="${id}"]::before {
  display: block;
  height: 100%;
  top: 0;
  background: radial-gradient(55% 90% at 15% -10%, ${rgba(p.hi, 0.16)}, transparent 60%);
}
#card[data-theme="${id}"] #art {
  border-radius: ${Math.max(0, p.radius - 2)}px;
  border-color: ${rgba(p.accent, 0.5)};
  box-shadow: 0 8px 22px rgba(0, 0, 0, .5), 0 0 18px ${rgba(p.accent, 0.25)};
}
#card[data-theme="${id}"] #eq i {
  background: linear-gradient(180deg, ${p.hi}, ${p.accent});
  box-shadow: 0 0 9px ${p.accent};
}
#card[data-theme="${id}"] #title { color: ${p.text}; }
#card[data-theme="${id}"] #artist { color: ${p.muted}; }
#card[data-theme="${id}"] #time { color: ${p.text}; text-shadow: 0 0 10px ${rgba(p.accent, 0.5)}; }
#card[data-theme="${id}"] #bar { background: ${rgba(p.accent, 0.2)}; }
#card[data-theme="${id}"] #fill {
  background: linear-gradient(90deg, ${p.accent}, ${p.hi});
  box-shadow: 0 0 12px ${rgba(p.accent, 0.55)};
}
`;

const othemeCss = (id, name, p, note, deco) => `/* name: ${name} */
/* motyw nakładki w grach — ${note} */
.overlay {
  position: relative;
  grid-template-columns: 58px 1fr;
  gap: 13px;
  padding: 12px 44px 12px 12px;
  border-radius: ${p.radius}px;
  border: 1px solid ${rgba(p.accent, 0.55)};
  background:
    ${deco},
    linear-gradient(160deg, ${p.bg1}, ${p.bg2});
  box-shadow:
    0 0 0 1px ${rgba(p.hi, 0.1)},
    0 0 26px ${rgba(p.accent, 0.3)},
    0 16px 34px rgba(0, 0, 0, .6),
    inset 0 1px 0 ${rgba(p.hi, 0.22)};
}
.overlay .art {
  width: 58px;
  height: 58px;
  border-radius: ${Math.max(0, p.radius - 4)}px;
  border: 2px solid ${rgba(p.accent, 0.8)};
  box-shadow: 0 0 16px ${rgba(p.accent, 0.5)}, 0 8px 18px rgba(0, 0, 0, .5);
}
.overlay .meta strong {
  color: ${p.text};
  font-size: 14px;
  ${p.font ? `font-family: ${p.font};` : ''}
  ${p.letter !== '0' ? `letter-spacing: ${p.letter};` : ''}
  text-shadow: 0 0 12px ${rgba(p.accent, 0.5)};
}
.overlay .meta small { color: ${p.muted}; ${p.letter !== '0' ? `letter-spacing: ${p.letter};` : ''} }
.overlay .progress { height: 6px; border-radius: ${Math.max(0, p.radius / 3)}px; background: ${rgba(p.accent, 0.18)}; }
.overlay .fill {
  border-radius: ${Math.max(0, p.radius / 3)}px;
  background: linear-gradient(90deg, ${p.a2}, ${p.accent} 55%, ${p.hi});
  box-shadow: 0 0 12px ${rgba(p.accent, 0.8)};
}
.overlay .time { color: ${p.muted}; }
`;

module.exports = { themeJson, bthemeJson, qthemeCss, pthemeCss, wthemeCss, othemeCss, rgba, rgb };
